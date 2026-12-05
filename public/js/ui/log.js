// Log from the app: sends lines to the server (view with: npm run log) and writes
// them to the browser console. Offline they only go to the console. The app never waits for it.

function send(level, message) {
  (level === "error" ? console.error : level === "warning" ? console.warn : console.log)(`[${level}] ${message}`);
  fetch("api/log", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ level, message: String(message).slice(0, 2000) }),
  }).catch(() => {});
}

export const info = (message) => send("info", message);
export const warning = (message) => send("warning", message);
export const error = (message) => send("error", message);
