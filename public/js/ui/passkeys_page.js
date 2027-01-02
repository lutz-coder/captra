// Settings → Profil → "Deine Passkeys": the passkeys of the account you are logged in with.
// A new device (another phone, a laptop) gets its passkey with a link from the page "Einladen" (ui/pages/invite.js).
// A second passkey on THIS device (a security key) is registered
// directly (server/auth.js: a logged-in user may register more passkeys without an invite).
// Not in the demo (it has no passkeys).
// The passkey ceremony needs SimpleWebAuthn, which only the login pages load: it is loaded here when first needed.
import { call, explain } from "../login/auth_client.js";
import { el, esc, on, setHtml, setText } from "./dom.js";
import { LOCALE, t } from "../i18n.js";

const SCRIPT = "vendor/simplewebauthn-browser.umd.min.js";
const date = (value) => (value ? new Date(value).toLocaleDateString(LOCALE, { day: "numeric", month: "short", year: "numeric" }) : "");

function loadWebauthn() {
  if (window.SimpleWebAuthnBrowser) return Promise.resolve(window.SimpleWebAuthnBrowser);
  return new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = SCRIPT;
    script.onload = () => resolve(window.SimpleWebAuthnBrowser);
    script.onerror = () => reject(new Error(t("Passkey-Funktion nicht geladen. Bist du online?")));
    document.head.append(script);
  });
}

// One line per passkey; the last one cannot be removed (you would lock yourself out)
export function passkeyRows(keys) {
  const list = Array.isArray(keys) ? keys : [];
  return list.map((k) => `<li><span><strong>${esc(k.name || t("Passkey"))}</strong>`
    + `<small>${esc([k.deviceType === "multiDevice" ? t("synchronisiert (z. B. iCloud)") : t("nur auf einem Gerät"),
      date(k.createdAt) ? t(`seit ${date(k.createdAt)}`) : ""].filter(Boolean).join(" · "))}</small></span>`
    + (list.length > 1 ? `<button class="link-button danger" data-passkey-remove="${esc(k.id)}">${esc(t("Entfernen"))}</button>` : "")
    + "</li>").join("");
}

async function render() {
  if (document.body.dataset.role === "demo") return;
  try {
    const keys = await call("GET", "/passkey/list-user-passkeys");
    setHtml("passkey-list", passkeyRows(keys) || `<li class="muted">${esc(t("Keine gefunden."))}</li>`);
    setText("passkey-status", "");
  } catch (error) {
    setHtml("passkey-list", "");
    setText("passkey-status", explain(error));
  }
}

async function add() {
  setText("passkey-status", t("Folge den Schritten deines Geräts …"));
  try {
    const webauthn = await loadWebauthn();
    const options = await call("GET", "/passkey/generate-register-options");
    const response = await webauthn.startRegistration({ optionsJSON: options });
    await call("POST", "/passkey/verify-registration", { response, name: (el("passkey-name").value || "").trim().slice(0, 40) || undefined });
    el("passkey-name").value = "";
    await render();
    setText("passkey-status", t("Neuer Passkey gespeichert. Du kannst dich jetzt auch damit anmelden."));
  } catch (error) {
    setText("passkey-status", explain(error));
  }
}

export function setup() {
  on("click", '#data-menu [data-section="profile"]', render);
  on("click", "#passkey-add", add);
  on("click", "[data-passkey-remove]", async (event, button) => {
    if (!confirm(t("Diesen Passkey entfernen? Auf dem Gerät damit kannst du dich dann nicht mehr anmelden."))) return;
    try {
      await call("POST", "/passkey/delete-passkey", { id: button.dataset.passkeyRemove });
      await render();
    } catch (error) {
      setText("passkey-status", explain(error));
    }
  });
}
