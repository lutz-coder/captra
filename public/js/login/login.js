// login.html: log in with a passkey, or open the demo with its password.
import "../i18n.js";   // English or German (translates this page)
import { call, explain, hasSession, show, webauthn } from "./auth_client.js";

const goToApp = () => window.location.replace("./");

async function passkeyLogin() {
  show("login-error", "");
  try {
    const options = await call("GET", "/passkey/generate-authenticate-options");
    const response = await webauthn().startAuthentication({ optionsJSON: options });
    await call("POST", "/passkey/verify-authentication", { response });
    goToApp();
  } catch (error) {
    show("login-error", explain(error));
  }
}

async function demoLogin(event) {
  event.preventDefault();
  show("login-error", "");
  try {
    await call("POST", "/demo/sign-in", { password: document.getElementById("demo-password").value });
    goToApp();
  } catch (error) {
    show("login-error", error.status === 404 ? "Die Demo ist gerade ausgeschaltet." : explain(error));
  }
}

window.addEventListener("DOMContentLoaded", async () => {
  if (await hasSession()) {
    goToApp();
    return;
  }
  document.getElementById("login-passkey").addEventListener("click", passkeyLogin);
  document.getElementById("demo-form").addEventListener("submit", demoLogin);
  if (!webauthn() || !webauthn().browserSupportsWebAuthn()) {
    show("login-error", "Dieser Browser kann keine Passkeys. Nimm Safari, Chrome, Edge oder Firefox in einer aktuellen Version.");
  }
});
