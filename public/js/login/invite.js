// invite.html#<token>: the invite link. Creates the passkey for a new account (or a new device of an existing one).
// The token is in the part after "#", which the browser never sends to a server or puts into logs.
import "../i18n.js";   // English or German (translates this page)
import { call, explain, show, webauthn } from "./auth_client.js";

const token = window.location.hash.slice(1);

async function createPasskey() {
  show("invite-error", "");
  const button = document.getElementById("invite-passkey");
  button.disabled = true;
  try {
    // Someone else logged in on this device? Then the new passkey must not end up in that account.
    await call("POST", "/sign-out", {}).catch(() => {});
    const options = await call("GET", `/passkey/generate-register-options?context=${encodeURIComponent(token)}`);
    const response = await webauthn().startRegistration({ optionsJSON: options });
    await call("POST", "/passkey/verify-registration", { response, createSession: true });
    history.replaceState(null, "", "invite.html");   // the used token out of the address bar
    window.location.replace("./");
  } catch (error) {
    show("invite-error", explain(error));
    button.disabled = false;
  }
}

window.addEventListener("DOMContentLoaded", async () => {
  let info = { valid: false };
  try {
    const response = await fetch(`/api/invite?token=${encodeURIComponent(token)}`, { cache: "no-store" });
    info = await response.json();
  } catch { /* offline */ }
  if (!info.valid) {
    document.getElementById("invite-title").textContent = "Link abgelaufen";
    document.getElementById("invite-text").textContent = "Dieser Link gilt nicht (mehr). Jeder Link funktioniert nur einmal und nur eine Zeit lang. Frag nach einem neuen oder mach dir in captra unter Einstellungen → Profil einen neuen.";
    return;
  }
  document.getElementById("invite-title").textContent = info.name ? `Hallo ${info.name}!` : "Willkommen!";
  document.getElementById("invite-text").textContent = info.newAccount
    ? "Du bist zu captra eingeladen. Leg jetzt deinen Passkey an, dann bist du drin."
    : "Leg einen Passkey für dieses Gerät an. Danach meldest du dich hier mit Face ID oder Touch ID an.";
  const button = document.getElementById("invite-passkey");
  button.hidden = false;
  button.addEventListener("click", createPasskey);
});
