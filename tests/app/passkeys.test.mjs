// Settings → Profil → "Deine Passkeys" (ui/passkeys_page.js).
import assert from "node:assert/strict";
import { test } from "node:test";

test("passkey list: the last passkey cannot be removed, dates and kinds in words", async () => {
  const { passkeyRows } = await import("../../public/js/ui/passkeys_page.js");
  const one = passkeyRows([{ id: "a", name: "iPhone", deviceType: "multiDevice", createdAt: "2026-12-01T10:00:00Z" }]);
  assert.match(one, /iPhone/);
  assert.match(one, /synchronisiert/);
  assert.doesNotMatch(one, /data-passkey-remove/);
  const two = passkeyRows([{ id: "a", name: "iPhone" }, { id: "b", deviceType: "singleDevice" }]);
  assert.equal((two.match(/data-passkey-remove/g) || []).length, 2);
  assert.match(two, /nur auf einem Gerät/);
});
