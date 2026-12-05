// Talks to the login endpoints (/api/auth/*, server/auth.js). The passkey ceremony itself runs in the
// browser through SimpleWebAuthn (vendor/simplewebauthn-browser.umd.min.js, window.SimpleWebAuthnBrowser).

export async function call(method, path, body) {
  const response = await fetch(`/api/auth${path}`, {
    method,
    headers: body ? { "Content-Type": "application/json" } : {},
    body: body ? JSON.stringify(body) : undefined,
    credentials: "same-origin",
    cache: "no-store",
  });
  let data = null;
  try { data = await response.json(); } catch { /* empty answer */ }
  if (!response.ok) {
    const error = new Error((data && (data.message || data.error)) || `Server antwortet mit ${response.status}`);
    error.status = response.status;
    throw error;
  }
  return data;
}

export const webauthn = () => window.SimpleWebAuthnBrowser;

export async function hasSession() {
  try {
    const data = await call("GET", "/get-session");
    return Boolean(data && data.user);
  } catch {
    return false;
  }
}

// The browser's own messages are English and technical: say it in plain words
export function explain(error) {
  if (!error) return "";
  if (error.name === "NotAllowedError" || error.name === "AbortError") return "Abgebrochen. Probier es nochmal.";
  if (error.status === 429) return "Zu viele Versuche. Warte eine Minute.";
  if (error.status === 401) return error.message === "Wrong password." ? "Das Passwort stimmt nicht." : "Diesen Passkey kennt Captra nicht.";
  return error.message || String(error);
}

export function show(id, text) {
  const element = document.getElementById(id);
  element.textContent = text;
  element.hidden = !text;
}
