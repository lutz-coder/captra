// Where you opened the app per day (server/day_places.js): the city, never the IP address.
import assert from "node:assert/strict";
import { test } from "node:test";
import { localDay, placeOf, recordPlace } from "../../server/day_places.js";
import { fakeD1 } from "./fake_d1.mjs";

const CF = { city: "Berlin", country: "DE", regionCode: "BE", latitude: "52.52437", longitude: "13.41053", asn: 3209, timezone: "Europe/Berlin", clientTcpRtt: 12 };

test("only city, country, rounded coordinates and network; the day where you are", () => {
  const at = Date.parse("2026-12-14T23:30:00Z");   // already the 15th in Berlin
  assert.deepEqual(placeOf(CF, at), { day: "2026-12-15", city: "Berlin", country: "DE", region: "BE", lat: 52.5, lon: 13.4, asn: 3209 });
  assert.equal(localDay("Not/AZone", at), "2026-12-14");
  assert.equal(placeOf({ country: "DE" }), null);   // no city (local preview)
  assert.equal(placeOf(undefined), null);
});

test("one row per day, place and network", async () => {
  const db = fakeD1();
  const at = Date.parse("2026-12-14T10:00:00Z");
  assert.equal(await recordPlace(db, "anna-1", CF, at), true);
  await recordPlace(db, "anna-1", CF, at + 3600_000);
  await recordPlace(db, "anna-1", { ...CF, asn: 6805 }, at);
  const { results } = await db.prepare("SELECT * FROM day_places").all();
  assert.equal(results.length, 2);
  assert.equal(await recordPlace(db, "", CF, at), false);
});
