// The devices in the check report (engine/devices.mjs).
import assert from "node:assert/strict";
import { test } from "node:test";

import { summary } from "../../engine/check_report.mjs";
import { deviceLines, deviceName } from "../../engine/devices.mjs";
import { account, setup } from "./login_helpers.mjs";

const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko)";
const MAC = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit";

test("browser names become devices", () => {
  assert.equal(deviceName(`${IPHONE} Version/26.1 Mobile/15E148 Safari/604.1`), "iPhone (Safari)");
  assert.equal(deviceName(`${IPHONE} Mobile/15E148`), "iPhone (App auf dem Home-Bildschirm)");
  assert.equal(deviceName(`${MAC}/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36`), "Mac (Chrome)");
  assert.equal(deviceName("Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/29.0 Chrome/136.0.0.0 Mobile Safari/537.36"), "Android (Samsung Internet)");
  assert.equal(deviceName(null), "unbekanntes Gerät");
});

test("one line per account: open sessions and where the passkey is kept", async () => {
  const env = setup();
  const user = await (await account(env, { profile: "anna-1a2b", name: "Anna" })).user();
  await env.DB.prepare("UPDATE session SET userAgent = ?").bind(`${MAC}/605.1.15 (KHTML, like Gecko) Version/26.1 Safari/605.1.15`).run();
  await env.DB.prepare("INSERT INTO session (id, expiresAt, token, createdAt, updatedAt, userAgent, userId) VALUES ('old', '2020-01-01T00:00:00Z', 'x', '2019', '2019', ?, ?)").bind(IPHONE, user.id).run();
  await env.DB.prepare("UPDATE passkey SET aaguid = 'fbfc3007-154e-4ecc-8c0b-6e020557d7bd'").run();
  const lines = await deviceLines(env.DB, (id) => id.split("-")[0]);
  assert.deepEqual(lines, ["anna: Mac (Safari) · Passkey: iCloud-Schlüsselbund"]);
  assert.match(summary({ devices: lines }), /\*\*Geräte\*\*[^\n]*\n\n- anna: Mac/);
});
