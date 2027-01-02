// Page "Einladen" (profile picture → menu), for everyone: a link for one more device of your own account
// (functions/api/device.js) and links for new people (functions/api/invites.js). Nobody types a name: new people name
// their profile themselves. Below are only your own open invites; the admin sees all of them under Settings → Access.
// Not in the demo.
import { LOCALE, t } from "../../i18n.js";
import { el, esc, on, setHtml, setText, show } from "../dom.js";
import { hideLinkBox, setup as setupLinks, showLinkBox } from "../link_box.js";
import { register } from "../router.js";
import { request } from "../sync.js";

const day = (ms) => new Date(ms).toLocaleDateString(LOCALE, { day: "numeric", month: "short" });

// One line per open invite: when it was made and how long it works (nothing else is known about the person)
export const inviteRows = (invites) => invites.map((i) => `<li><span>${esc(t(`Link vom ${day(i.created_at)}`))}<small>${esc(t(`gilt bis ${day(i.expires_at)}`))}</small></span>`
  + `<button type="button" class="link-button" data-invite-cancel="${esc(i.id)}">Zurückziehen</button></li>`).join("");

async function renderOpen() {
  try {
    const { invites, most } = await request("GET", "api/invites");
    setHtml("invite-open", inviteRows(invites));
    show("invite-open-box", invites.length > 0);
    const full = most > 0 && invites.length >= most;
    el("invite-new").disabled = full;
    setText("invite-status", full ? t(`Mehr als ${most} offene Einladungen gehen nicht. Zieh eine zurück oder warte, bis eine angenommen ist.`) : "");
  } catch (error) {
    setText("invite-status", error.message);
  }
}

// make a link and show it in its box; the button waits meanwhile
async function makeLink(button, url, box, status, texts) {
  button.disabled = true;
  setText(status, "");
  try {
    const { link, expires } = await request("POST", url, {});
    await showLinkBox(box, { link, ...texts(expires) });
  } catch (error) {
    setText(status, error.message);
  } finally {
    button.disabled = false;
  }
}

register("invite", () => {
  if (document.body.dataset.role === "demo") return;
  hideLinkBox("device-box");   // an old link is not valid for long and is never shown twice
  hideLinkBox("invite-box");
  setText("device-status", "");
  renderOpen();
});

export function setup() {
  setupLinks();
  on("click", "#device-link", (event, button) => makeLink(button, "api/device", "device-box", "device-status", (expires) => ({
    shareTitle: "captra",
    note: t(`Gilt einmal, bis ${new Date(expires).toLocaleTimeString(LOCALE, { hour: "2-digit", minute: "2-digit" })} Uhr.`),
  })));
  on("click", "#invite-new", async (event, button) => {
    await makeLink(button, "api/invites", "invite-box", "invite-status", (expires) => ({
      shareTitle: t("Einladung zu captra"), note: t(`Gilt für eine Person, bis ${new Date(expires).toLocaleDateString(LOCALE, { day: "numeric", month: "long" })}.`),
    }));
    renderOpen();
  });
  on("click", "[data-invite-cancel]", async (event, button) => {
    await request("DELETE", `api/invites?id=${encodeURIComponent(button.dataset.inviteCancel)}`).catch(() => {});
    hideLinkBox("invite-box");
    renderOpen();
  });
}
