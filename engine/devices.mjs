// Which devices everyone logs in with, for the Discord report (private, so with names; never for the public log).
// A passkey does not name its device: it says where it is kept (aaguid, e.g. the iCloud keychain, shared by all devices
// of that account). The devices come from the browser names of the open sessions.

// https://github.com/passkeydeveloper/passkey-authenticator-aaguids
const KEEPERS = {
  "fbfc3007-154e-4ecc-8c0b-6e020557d7bd": "iCloud-Schlüsselbund",
  "dd4ec289-e01d-41c9-bb89-70fa845d4bf2": "iCloud-Schlüsselbund (verwaltet)",
  "ea9b8d66-4d01-1d21-3ce4-b6b48cb575d4": "Google Passwortmanager",
  "adce0002-35bc-c60a-648b-0b25f1f05503": "Chrome auf dem Mac",
  "53414d53-554e-4700-0000-000000000000": "Samsung Pass",
  "08987058-cadc-4b81-b6e1-30de50dcbe96": "Windows Hello",
  "9ddd1817-af5a-4672-a2b9-3e3dd95000a9": "Windows Hello",
  "6028b017-b1d4-4c02-b4b3-afcdafc96bb2": "Windows Hello",
  "bada5566-a7aa-401f-bd96-45619a55120d": "1Password",
  "d548826e-79b4-db40-a3d8-11116f7e8349": "Bitwarden",
};
const SYSTEMS = [[/iPhone/, "iPhone"], [/iPad/, "iPad"], [/Android/, "Android"], [/Macintosh/, "Mac"], [/Windows/, "Windows"], [/CrOS/, "Chromebook"], [/Linux/, "Linux"]];
const BROWSERS = [[/SamsungBrowser/, "Samsung Internet"], [/Edg/, "Edge"], [/Firefox|FxiOS/, "Firefox"], [/OPR/, "Opera"], [/Chrome|CriOS/, "Chrome"], [/Safari/, "Safari"]];

const first = (list, text) => (list.find(([pattern]) => pattern.test(text)) || [])[1];

// "iPhone (Safari)". On iPhone and iPad an app on the home screen leaves "Safari" out.
export function deviceName(userAgent) {
  const system = first(SYSTEMS, userAgent || "");
  if (!system) return "unbekanntes Gerät";
  const browser = first(BROWSERS, userAgent) || (system.startsWith("iP") ? "App auf dem Home-Bildschirm" : "");
  return browser ? `${system} (${browser})` : system;
}

// One line per account with a passkey, e.g. "anna: iPhone (Safari), Mac (Chrome) · Passkey: iCloud-Schlüsselbund"
export async function deviceLines(db, nameOf, now = Date.now()) {
  const { results: keys } = await db.prepare('SELECT u.id, u.profile, p.aaguid, p.deviceType FROM passkey p JOIN "user" u ON u.id = p.userId ORDER BY u.createdAt, p.createdAt').all();
  const { results: sessions } = await db.prepare("SELECT userId, userAgent, expiresAt FROM session ORDER BY updatedAt DESC").all();
  const people = new Map();
  for (const key of keys) {
    const person = people.get(key.id) || { name: nameOf(key.profile), keepers: [] };
    person.keepers.push(KEEPERS[key.aaguid] || (key.deviceType === "multiDevice" ? "anderer Passwortmanager" : "nur auf einem Gerät"));
    people.set(key.id, person);
  }
  return [...people].map(([id, { name, keepers }]) => {
    const open = sessions.filter((s) => s.userId === id && new Date(s.expiresAt).getTime() > now);
    const devices = [...new Set(open.map((s) => deviceName(s.userAgent)))];
    return `${name}: ${devices.join(", ") || "gerade nirgends angemeldet"} · Passkey: ${keepers.join(", ")}`;
  });
}
