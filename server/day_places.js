// Where you opened the app, per day: the city Cloudflare names for the request (request.cf), never the IP address.
//
// Used by the engine to measure whether weather, daylight, travel or being away from home change how much you read
// (engine/python/weather.py), and which days are public holidays there (engine/python/days_off.py).
// Stored per profile and day: city, country, region (federal state), coordinates rounded to 0.1° (about 10 km,
// the city centre Cloudflare gives anyway) and the network's number (ASN): your home Wi-Fi usually has another
// provider than mobile data, so the most frequent pair of city and network counts as "zuhause".
// One row per profile, day, city and network: opening the app ten times in one place writes one row.

// Table day_places: server/schema.sql
const round1 = (v) => Math.round(Number(v) * 10) / 10;

// The local day where you are (Cloudflare names the time zone of the place), e.g. "2026-12-14"
export function localDay(timeZone, now = Date.now()) {
  try {
    return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(now));
  } catch {
    return new Date(now).toISOString().slice(0, 10);
  }
}

// request.cf → the row to save, or null when Cloudflare names no place (local preview, some networks)
export function placeOf(cf, now = Date.now()) {
  if (!cf || !cf.city || cf.latitude === undefined || cf.longitude === undefined) return null;
  const lat = round1(cf.latitude);
  const lon = round1(cf.longitude);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  return { day: localDay(cf.timezone, now), city: String(cf.city).slice(0, 80), country: String(cf.country || "").slice(0, 2),
    region: String(cf.regionCode || "").slice(0, 10),
    lat, lon, asn: Number(cf.asn) || 0 };
}

export async function recordPlace(db, profile, cf, now = Date.now()) {
  const place = placeOf(cf, now);
  if (!db || !profile || !place) return false;
  await db.prepare("INSERT OR IGNORE INTO day_places (profile, day, city, country, region, lat, lon, asn) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
    .bind(profile, place.day, place.city, place.country, place.region, place.lat, place.lon, place.asn).run();
  return true;
}
