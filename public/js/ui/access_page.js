// Settings → Access (admin only; the server checks it too, functions/api/admin/*):
// all accounts with who invited them, a link for someone's new device, all open invites, taking access away or deleting
// account and profile. Inviting new people is on the page "Einladen" (ui/pages/invite.js); from here only for an existing
// profile or as admin. And "Abmelden" in the profile menu.
import { isAdmin } from "./access.js";
import { el, esc, on, setHtml, setText } from "./dom.js";
import { showLinkBox } from "./link_box.js";
import { allProfiles, removeProfile } from "./profiles.js";
import { request } from "./sync.js";
import { LOCALE, t } from "../i18n.js";

const ROLE_NAMES = { admin: "Admin", member: "Mitglied" };
const date = (ms) => (ms ? new Date(ms).toLocaleDateString(LOCALE, { day: "numeric", month: "short", year: "numeric" }) : "nie");

const showLink = ({ link, expires }) => showLinkBox("access-link", { link, shareTitle: t("Einladung zu captra"), note: t(`Gilt für eine Person, bis ${date(expires)}.`) });

async function render() {
  if (!isAdmin()) return;
  const profiles = allProfiles();
  // "Neues Profil" first (the usual case: someone new); a choice made before stays when the list is redrawn
  const select = el("invite-profile");
  const chosen = select.value;
  select.innerHTML = '<option value="">Neues Profil (legt die Person selbst an)</option>'
    + profiles.map((p) => `<option value="${esc(p.id)}">${esc(p.name)}</option>`).join("");
  if ([...select.options].some((o) => o.value === chosen)) select.value = chosen;
  try {
    const [{ users }, { invites }] = await Promise.all([request("GET", "api/admin/users"), request("GET", "api/admin/invites")]);
    const profileName = (id) => (profiles.find((p) => p.id === id) || {}).name || id || "–";
    const nameOf = (u) => (u.profile ? profileName(u.profile) : u.name || "–");
    const accountName = (id) => { const u = users.find((x) => x.id === id); return u ? nameOf(u) : ""; };
    setHtml("access-users", users.map((u) => {
      const name = nameOf(u);
      const by = accountName(u.invitedBy);
      return `<li><span><strong translate="no">${esc(name)}</strong><small>${esc(t(ROLE_NAMES[u.role] || u.role))}${by ? ` · ${esc(t(`eingeladen von ${by}`))}` : ""}`
        + ` · ${u.passkeys} Passkey${u.passkeys === 1 ? "" : "s"} · zuletzt ${esc(date(Date.parse(u.lastSeen) || Number(u.lastSeen)))}</small></span>`
        + `<button class="link-button" data-access-device="${esc(u.id)}">Neues Gerät</button>`
        + (u.own ? "" :   // the server refuses to remove your own account
           `<button class="link-button danger" data-access-remove="${esc(u.id)}" data-name="${esc(name)}">Zugang entfernen</button>`
        + `<button class="link-button danger" data-access-delete="${esc(u.id)}" data-profile="${esc(u.profile)}" data-name="${esc(name)}">Zugang und Profil löschen</button>`) + "</li>";
    }).join("") || '<li class="muted">Noch keine.</li>');
    setHtml("access-invites", invites.map((i) => {
      const by = i.user_id ? "" : accountName(i.created_by);
      const what = i.user_id ? t("neues Gerät") : t(ROLE_NAMES[i.role] || i.role);
      const known = profiles.some((p) => p.id === i.profile);
      return `<li><span><strong>${esc(known ? profileName(i.profile) : t("Neue Person"))}</strong>`
        + `<small>${esc(what)}${by ? ` · ${esc(t(`eingeladen von ${by}`))}` : ""} · gilt bis ${esc(date(i.expires_at))}</small></span>`
        + `<button class="link-button" data-access-cancel="${esc(i.id)}">Zurückziehen</button></li>`;
    }).join("") || '<li class="muted">Keine.</li>');
  } catch (error) {
    setText("access-status", error.message);
  }
}

export function setup() {
  on("click", '#data-menu [data-section="access"]', render);
  on("submit", "#invite-form", async (event) => {
    event.preventDefault();
    try {
      await showLink(await request("POST", "api/admin/invites", { profile: el("invite-profile").value, role: el("invite-role").value }));
      render();
    } catch (error) {
      setText("access-status", error.message);
    }
  });
  on("click", "[data-access-device]", async (event, button) => {
    try {
      await showLink(await request("POST", "api/admin/invites", { userId: button.dataset.accessDevice }));
      render();
    } catch (error) {
      setText("access-status", error.message);
    }
  });
  on("click", "[data-access-remove]", async (event, button) => {
    if (!confirm(t(`Zugang von ${button.dataset.name} entfernen? Die Bücher bleiben.`))) return;
    try {
      await request("DELETE", `api/admin/users?id=${encodeURIComponent(button.dataset.accessRemove)}`);
      render();
    } catch (error) {
      setText("access-status", error.message);
    }
  });
  // the account first, so nothing can be uploaded again; then the profile with its books
  on("click", "[data-access-delete]", async (event, button) => {
    const { accessDelete: id, profile, name } = button.dataset;
    if (!confirm(t(`${name} ganz löschen: Zugang, Profil und alle Bücher? Das lässt sich nicht rückgängig machen.`))) return;
    try {
      const { shared } = await request("DELETE", `api/admin/users?id=${encodeURIComponent(id)}`);
      if (profile && !shared) await removeProfile(profile);
      await render();
      setText("access-status", shared ? t("Zugang gelöscht. Das Profil bleibt, weil noch ein anderer Zugang dazu gehört.") : "");
    } catch (error) {
      setText("access-status", error.message);
    }
  });
  on("click", "[data-access-cancel]", async (event, button) => {
    await request("DELETE", `api/admin/invites?id=${encodeURIComponent(button.dataset.accessCancel)}`).catch(() => {});
    render();
  });
  on("click", "#sign-out", async () => {
    await fetch("/api/auth/sign-out", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}", credentials: "same-origin" }).catch(() => {});
    window.location.replace("login.html");
  });
}
