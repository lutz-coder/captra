// Settings → Access (admin only; the server checks it too, functions/api/admin/*):
// invite people, see accounts, a link for a new device, cancel invites. And "Abmelden" in the profile menu.
import { isAdmin } from "./access.js";
import { el, esc, on, setHtml, setText } from "./dom.js";
import { allProfiles } from "./profiles.js";
import { request } from "./sync.js";

const ROLE_NAMES = { admin: "Admin", member: "Mitglied" };
const date = (ms) => (ms ? new Date(ms).toLocaleDateString("de-DE", { day: "numeric", month: "short", year: "numeric" }) : "nie");

function showLink(link) {
  el("invite-result").hidden = false;
  el("invite-link").value = link;
  el("invite-share").hidden = !navigator.share;
  setText("access-status", "Der Link wird nur jetzt angezeigt. Schick ihn der Person direkt (nicht öffentlich posten).");
}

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
    setHtml("access-users", users.map((u) => `<li><span><strong>${esc(u.name)}</strong> · ${esc(ROLE_NAMES[u.role] || u.role)} · Profil ${esc(profileName(u.profile))}`
      + `<small>${u.passkeys} Passkey${u.passkeys === 1 ? "" : "s"} · zuletzt ${esc(date(Date.parse(u.lastSeen) || Number(u.lastSeen)))}</small></span>`
      + `<button class="link-button" data-access-device="${esc(u.id)}">Neues Gerät</button>`
      + `<button class="link-button danger" data-access-remove="${esc(u.id)}" data-name="${esc(u.name)}">Entfernen</button></li>`).join("")
      || '<li class="muted">Noch keine.</li>');
    setHtml("access-invites", invites.map((i) => `<li><span><strong>${esc(i.name || profileName(i.profile))}</strong>`
      + `<small>${i.user_id ? "neues Gerät" : esc(ROLE_NAMES[i.role] || i.role)} · gilt bis ${esc(date(i.expires_at))}</small></span>`
      + `<button class="link-button" data-access-cancel="${esc(i.id)}">Zurückziehen</button></li>`).join("")
      || '<li class="muted">Keine.</li>');
  } catch (error) {
    setText("access-status", error.message);
  }
}

export function setup() {
  on("click", '#data-menu [data-section="access"]', render);
  on("submit", "#invite-form", async (event) => {
    event.preventDefault();
    try {
      const answer = await request("POST", "api/admin/invites", {
        name: el("invite-name").value, profile: el("invite-profile").value, role: el("invite-role").value,
      });
      showLink(answer.link);
      render();
    } catch (error) {
      setText("access-status", error.message);
    }
  });
  on("click", "[data-access-device]", async (event, button) => {
    try {
      showLink((await request("POST", "api/admin/invites", { userId: button.dataset.accessDevice })).link);
      render();
    } catch (error) {
      setText("access-status", error.message);
    }
  });
  on("click", "[data-access-remove]", async (event, button) => {
    if (!confirm(`Zugang von ${button.dataset.name} entfernen? Die Bücher des Profils bleiben. Wieder rein kommt die Person nur mit einer neuen Einladung.`)) return;
    try {
      await request("DELETE", `api/admin/users?id=${encodeURIComponent(button.dataset.accessRemove)}`);
      render();
    } catch (error) {
      setText("access-status", error.message);
    }
  });
  on("click", "[data-access-cancel]", async (event, button) => {
    await request("DELETE", `api/admin/invites?id=${encodeURIComponent(button.dataset.accessCancel)}`).catch(() => {});
    render();
  });
  on("click", "#invite-copy", async () => {
    try {
      await navigator.clipboard.writeText(el("invite-link").value);
      setText("access-status", "Kopiert.");
    } catch {
      el("invite-link").select();
    }
  });
  on("click", "#invite-share", () => navigator.share({ title: "Einladung zu Captra", url: el("invite-link").value }).catch(() => {}));
  on("click", "#sign-out", async () => {
    await fetch("/api/auth/sign-out", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}", credentials: "same-origin" }).catch(() => {});
    window.location.replace("login.html");
  });
}
