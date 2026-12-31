"""Do weather, daylight, travel or being away from home change how much you read? A measurement, only in the report.
Holidays, weekends and vacation: days_off.py.

Where you were: the city you opened the app from, per day (server/day_places.js, table day_places; never the IP
address). Your home is the place you open it from most often (only real records count, not days entered by hand,
which have no network number); a day far from it is a travel day. The measurement starts on the first day with a
place: days before are unknown and left out. A day without a record after that keeps the last known place.
The weather of a place: Open-Meteo's archive (free, no key, data from 1940 on), one row per place and month in
the table weather_months, fetched once (the last days again until they are final).

Measured against your pages per day (stats/pace.js dailyPages, as the app's "Verlauf"). Every day is compared with
the average of its own month, so winter against summer does not count as a weather effect. The uncertainty comes
from resampling whole weeks (bootstrap). An effect counts as real only when its range excludes zero.
Nothing of this is shown in the app until a measurement shows a real effect.
"""

import json
import math
import time
import urllib.parse
import urllib.request
from collections import Counter
from datetime import date, timedelta

import numpy as np

import days_off
from connection import USER_AGENT

ARCHIVE = "https://archive-api.open-meteo.com/v1/archive"
DAILY = ["temperature_2m_max", "temperature_2m_min", "precipitation_sum", "sunshine_duration", "daylight_duration", "cloud_cover_mean"]
FINAL_AFTER_DAYS = 6     # the archive is complete about five days later; until then a month is fetched again
TRAVEL_KM = 50           # farther from home than this = travel day
RAINY_MM = 1.0           # a rainy day has at least this much rain
SUNNY_H = 6.0            # a sunny day has at least this many hours of sun
MIN_DAYS = 30            # each side of a comparison needs at least this many days
BOOTSTRAP = 2000
MONTHS_PER_RUN = 240     # at most this many months fetched per run (20 years at home: the first run)


def place_key(lat, lon):
    return f"{round(float(lat), 1)},{round(float(lon), 1)}"


def km(a, b):
    (lat1, lon1), (lat2, lon2) = [tuple(map(float, p.split(","))) for p in (a, b)]
    p1, p2 = math.radians(lat1), math.radians(lat2)
    h = math.sin((p2 - p1) / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(math.radians(lon2 - lon1) / 2) ** 2
    return 12742 * math.asin(math.sqrt(h))


# ------------------------------------------------------------ where you were

def where(rows, until=None):
    """day_places rows → {home, home_net, days: {day: {place, travel, home_net}}}, every day from the first record
    to until (default: the last record). home_net None = not known that day (no record, the last place carried on)."""
    if not rows:
        return {"home": None, "home_net": None, "days": {}}
    real = [r for r in rows if r["asn"]] or rows   # days entered by hand (no network) do not decide home
    per_place = Counter((place_key(r["lat"], r["lon"])) for r in real)
    home = per_place.most_common(1)[0][0]
    nets = Counter((place_key(r["lat"], r["lon"]), r["asn"]) for r in rows if place_key(r["lat"], r["lon"]) == home and r["asn"])
    home_net = nets.most_common(1)[0][0][1] if nets else None
    days = {}
    for r in sorted(rows, key=lambda r: r["day"]):
        place = place_key(r["lat"], r["lon"])
        travel = km(place, home) > TRAVEL_KM
        d = days.setdefault(r["day"], {"place": home, "travel": False, "home_net": None})
        if travel:   # a day with a stop far away counts as travel, at that place
            d.update(place=place, travel=True)
        if r["asn"]:   # entered by hand (no network number): unknown
            d["home_net"] = bool(d["home_net"]) or (not travel and home_net is not None and r["asn"] == home_net)
    first, last = min(days), max([*days, until or ""])
    day, before = date.fromisoformat(first), days[first]
    while day.isoformat() <= last:
        key = day.isoformat()
        if key in days:
            before = days[key]
        else:   # no record: still where you were last
            days[key] = {"place": before["place"], "travel": before["travel"], "home_net": None}
        day += timedelta(days=1)
    return {"home": home, "home_net": home_net, "days": dict(sorted(days.items()))}


# ------------------------------------------------------------ weather (Open-Meteo)

def month_range(first, last):
    y, m = int(first[:4]), int(first[5:7])
    while f"{y:04d}-{m:02d}" <= last[:7]:
        yield f"{y:04d}-{m:02d}"
        y, m = (y + 1, 1) if m == 12 else (y, m + 1)


def month_end(month):
    y, m = int(month[:4]), int(month[5:7])
    return (date(y + (m == 12), m % 12 + 1, 1) - timedelta(days=1)).isoformat()


def fetch(place, start, end):
    lat, lon = place.split(",")
    params = {"latitude": lat, "longitude": lon, "start_date": start, "end_date": end, "daily": ",".join(DAILY), "timezone": "auto"}
    request = urllib.request.Request(f"{ARCHIVE}?{urllib.parse.urlencode(params)}", headers={"User-Agent": USER_AGENT})
    with urllib.request.urlopen(request, timeout=60) as answer:
        return json.load(answer)


def by_day(payload):
    """Open-Meteo answer → {day: [max °C, min °C, rain mm, sun h, daylight h, clouds %]} (days without data left out)"""
    d = payload.get("daily") or {}
    out = {}
    for i, day in enumerate(d.get("time") or []):
        v = [d.get(k, [None] * (i + 1))[i] for k in DAILY]
        if any(x is None for x in v[:3]):
            continue
        out[day] = [round(v[0], 1), round(v[1], 1), round(v[2], 1), round((v[3] or 0) / 3600, 1), round((v[4] or 0) / 3600, 1),
                    round(v[5]) if v[5] is not None else None]
    return out


def weather(d1, place, first, last, today, now, get=fetch, budget=None):
    """{day: [...]} for a place from first to last (stored months read, missing ones fetched in one request)"""
    months = list(month_range(first, last))
    stored = {}
    for i in range(0, len(months), 90):
        part = months[i:i + 90]
        for r in d1(f"SELECT month, data, checked FROM weather_months WHERE place = ? AND month IN ({','.join('?' * len(part))})", [place, *part]) or []:
            stored[r["month"]] = r
    def final(m):   # fetched at least FINAL_AFTER_DAYS after the month ended
        return m in stored and date.fromtimestamp(stored[m]["checked"] / 1000) >= date.fromisoformat(month_end(m)) + timedelta(days=FINAL_AFTER_DAYS)
    missing = [m for m in months if not final(m)]
    if budget is not None:
        missing = missing[:max(0, budget["left"])]
        budget["left"] -= len(missing)
    days = {}
    for m in months:
        if m in stored and m not in missing:
            days.update(json.loads(stored[m]["data"]))
    if missing:
        end = min(month_end(missing[-1]), (date.fromisoformat(today) - timedelta(days=1)).isoformat())
        fetched = by_day(get(place, f"{missing[0]}-01", end))
        for m in missing:
            part = {d: v for d, v in fetched.items() if d.startswith(m)}
            d1("INSERT OR REPLACE INTO weather_months (place, month, data, checked) VALUES (?, ?, ?, ?)",
               [place, m, json.dumps(part, separators=(",", ":")), now])   # also empty: not asked again every night
            days.update(part)
    return days


# ------------------------------------------------------------ the measurement

def _weeks(days):
    return np.array([date.fromisoformat(d).toordinal() // 7 for d in days])


def effect(residual, mask, weeks, rng, runs=BOOTSTRAP, min_days=MIN_DAYS):
    """Mean residual where mask minus where not, with a 90 % range from resampling weeks. None with too few days.
    real: about ten comparisons are made at once, so by chance one of them would often miss zero with the 90 % range.
    It needs the 99 % range and MIN_DAYS on each side."""
    if mask.sum() < min_days or (~mask).sum() < min_days:
        return None
    diff = residual[mask].mean() - residual[~mask].mean()
    unique = np.unique(weeks)
    index = {w: np.flatnonzero(weeks == w) for w in unique}
    draws = []
    for _ in range(runs):
        pick = np.concatenate([index[w] for w in rng.choice(unique, len(unique))])
        m = mask[pick]
        if m.sum() and (~m).sum():
            draws.append(residual[pick][m].mean() - residual[pick][~m].mean())
    low, high, lowest, highest = np.percentile(draws, [5, 95, 0.5, 99.5]) if draws else (diff, diff, 0, 0)
    enough = min(mask.sum(), (~mask).sum()) >= MIN_DAYS
    return {"pages": round(float(diff), 1), "low": round(float(low), 1), "high": round(float(high), 1),
            "days": int(mask.sum()), "other": int((~mask).sum()), "real": bool(enough and (lowest > 0 or highest < 0))}


def _correlation(a, b):
    a, b = np.asarray(a, dtype=float), np.asarray(b, dtype=float)
    if a.std() == 0 or b.std() == 0:
        return None
    return round(float(np.corrcoef(a, b)[0, 1]), 2)


def measure(reading_days, weather_days, place_days, seed=1):
    """reading_days: [[day, pages]], weather_days: {day: [...]}, place_days: where()["days"] → results per comparison"""
    rows = [(d, p, weather_days[d]) for d, p in reading_days if d in weather_days]
    if len(rows) < 2 * MIN_DAYS:
        return {"days": len(rows)}
    days = [d for d, _, _ in rows]
    pages = np.array([p for _, p, _ in rows], dtype=float)
    w = np.array([v[:5] for _, _, v in rows], dtype=float)
    month = np.array([d[:7] for d in days])
    mean = {m: pages[month == m].mean() for m in set(month)}
    residual = pages - np.array([mean[m] for m in month])   # compared with the same month: no season effect
    weeks = _weeks(days)
    rng = np.random.default_rng(seed)
    out = {"days": len(rows), "mean": round(float(pages.mean()), 1),
           "rain": effect(residual, w[:, 2] >= RAINY_MM, weeks, rng),
           "sun": effect(residual, w[:, 3] >= SUNNY_H, weeks, rng),
           "warm": effect(residual, w[:, 0] >= np.median(w[:, 0]), weeks, rng),
           # daylight changes only with the season: here the months against each other (a correlation, not a test)
           "daylight": _correlation([w[month == m, 4].mean() for m in mean], list(mean.values())) if len(mean) >= 12 else None}
    recorded = np.array([d in place_days for d in days])
    if recorded.sum() >= 2 * MIN_DAYS:
        sel = recorded
        travel = np.array([place_days[d]["travel"] for d in np.array(days)[sel]])
        out["travel"] = effect(residual[sel], travel, weeks[sel], rng)
    known = np.array([d in place_days and place_days[d]["home_net"] is not None for d in days])
    if known.sum() >= 2 * MIN_DAYS:   # home network only on days with a real record
        net = np.array([bool(place_days[d]["home_net"]) for d in np.array(days)[known]])
        out["home_net"] = effect(residual[known], net, weeks[known], rng)
    out["recorded"] = int(recorded.sum())
    return out


def run(d1, inp, now=None, get=fetch, budget=None):
    """One profile: places, weather, measurement → result for the report"""
    now = now or int(time.time() * 1000)
    today = inp.get("today") or date.today().isoformat()
    rows = d1("SELECT day, city, country, region, lat, lon, asn FROM day_places WHERE profile = ?", [inp["profile"]]) or []
    yesterday = (date.fromisoformat(today) - timedelta(days=1)).isoformat()
    w = where(rows, until=yesterday)
    if not w["home"]:
        return {"note": "noch kein Ort gespeichert (kommt mit dem nächsten Öffnen der App)"}
    since = min(w["days"])   # before the first place nothing is known: left out
    history = [r for r in inp.get("reading_days") or [] if r[0] < today]
    # holidays, weekends and vacation (days_off.py): over the whole history, no weather needed
    free = days_off.measure(history, w["days"], rows, w["home"], place_key, effect)
    reading = [r for r in history if since <= r[0]]
    if not reading:
        return {"note": "keine Lesetage", "places": len(rows), "days_off": free}
    weather_days = weather(d1, w["home"], reading[0][0], reading[-1][0], today, now, get, budget)
    for place in {d["place"] for d in w["days"].values() if d["travel"]}:
        trip = sorted(day for day, d in w["days"].items() if d["place"] == place)
        away = weather(d1, place, trip[0], trip[-1], today, now, get, budget)
        weather_days.update({day: away[day] for day in trip if day in away})
    result = measure(reading, weather_days, w["days"])
    result["days_off"] = free
    result["places"] = len(rows)
    result["since"] = since
    result["travel_days"] = sum(1 for d in w["days"].values() if d["travel"])
    return result


def _line(name, e):
    if not e:
        return f"- {name}: zu wenige Tage"
    comma = lambda x: f"{x:g}".replace(".", ",")
    sign = "+" if e["pages"] > 0 else "−" if e["pages"] < 0 else "±"
    return (f"- {name}: {sign}{comma(abs(e['pages']))} Seiten/Tag (90 %: {comma(e['low'])} bis {comma(e['high'])}; {e['days']} gegen {e['other']} Tage)"
            + (" · **echter Zusammenhang**" if e["real"] else " · kein klarer Zusammenhang"))


def report(r):
    if not r:
        return []
    z = _weather_report(r)
    free = days_off.report(r.get("days_off"), _line)
    return [*z[:-1], *free, ""] if free else z


def _weather_report(r):
    z = ["#### Wetter, freie Tage und Orte (Messung, noch nicht in der App)", ""]
    if r.get("error") or r.get("note"):
        return z + [r.get("error") or r["note"], ""]
    if "rain" not in r:
        since = f" seit {r['since']} (erster Tag mit Ort)" if r.get("since") else ""
        return z + [f"Erst {r.get('days', 0)} Lesetage mit Wetter{since}: zu wenige (nötig: {2 * MIN_DAYS}).", ""]
    since = f" seit {r['since']}" if r.get("since") else ""
    z.append(f"{r['days']} Tage{since}, im Schnitt {r['mean']:g} Seiten/Tag, jeder Tag verglichen mit seinem Monat.".replace(".", ",", 1))
    z += [_line("Regentage (ab 1 mm)", r["rain"]), _line(f"Sonnige Tage (ab {SUNNY_H:g} h Sonne)", r["sun"]),
          _line("Wärmere Tage (über dem Median)", r["warm"])]
    if r.get("daylight") is not None:
        z.append(f"- Tageslicht und Seiten über die Monate: Korrelation {r['daylight']:g}".replace(".", ","))
    z.append(f"- Orte bekannt: {r.get('recorded', 0)} Tage, davon {r.get('travel_days', 0)} unterwegs (über {TRAVEL_KM} km von zuhause)")
    if "travel" in r:
        z += [_line("Reisetage", r.get("travel")), _line("Im WLAN von zuhause (Anbieter)", r.get("home_net"))]
    return z + [""]
