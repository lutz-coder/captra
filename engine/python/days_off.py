"""Do public holidays, weekends, the days between the years or a vacation change how much you read? Part of the
measurement of weather and places (weather.py), only in the report.

Holidays and weekends are known for every day of your reading history, so unlike the weather this needs no record of
where you were: the holidays are those of your home (country and federal state of the place you open the app from most,
server/day_places.js), on travel days those of the country you were in. Package `holidays` (no request, no key).
Vacation = at least TRIP_DAYS travel days in a row. It is compared with the days at home around it, not with its month:
a trip that fills a whole month would otherwise only be compared with itself.
"""

from collections import Counter
from datetime import date, timedelta

import holidays
import numpy as np

MIN_DAYS = 15        # a year has only about ten public holidays
TRIP_DAYS = 3        # fewer travel days in a row = a short trip
AROUND = 60          # vacation is compared with the days at home this many days before and after
AROUND_MIN = 15


def home_region(rows, home, place_key):
    """day_places rows of the home place → (country, region), "" where unknown"""
    at_home = [r for r in rows if place_key(r["lat"], r["lon"]) == home]
    countries = Counter(r["country"] for r in at_home if r.get("country"))
    country = countries.most_common(1)[0][0] if countries else ""
    regions = Counter(r["region"] for r in at_home if r.get("region") and r.get("country") == country)
    return country, (regions.most_common(1)[0][0] if regions else "")


def calendar(country, region, years):
    """Public holidays of a country (and its region, when the package knows it) → {"2026-12-25", …}"""
    if not country:
        return set()
    try:
        known = holidays.country_holidays(country, subdiv=region or None, years=years)
    except NotImplementedError:   # unknown region: the holidays of the whole country; unknown country: none
        if not region:
            return set()
        return calendar(country, "", years)
    return {d.isoformat() for d in known}


def trips(place_days):
    """Travel days → (days of vacations, days of short trips)"""
    vacation, short, run = set(), set(), []
    for day in [*sorted(place_days), None]:
        if day and place_days[day]["travel"]:
            run.append(day)
            continue
        (vacation if len(run) >= TRIP_DAYS else short).update(run)
        run = []
    return vacation, short


def measure(reading_days, place_days, rows, home, place_key, effect, seed=1):
    """reading_days: [[day, pages]], place_days: weather.where()["days"], effect: weather.effect → results"""
    days = [d for d, _ in reading_days]
    if len(days) < 2 * MIN_DAYS:
        return {"days": len(days)}
    dates = [date.fromisoformat(d) for d in days]
    pages = np.array([p for _, p in reading_days], dtype=float)
    month = np.array([d[:7] for d in days])
    mean = {m: pages[month == m].mean() for m in set(month)}
    residual = pages - np.array([mean[m] for m in month])
    weeks = np.array([d.toordinal() // 7 for d in dates])
    rng = np.random.default_rng(seed)
    country, region = home_region(rows, home, place_key)
    years = range(dates[0].year, dates[-1].year + 1)
    at_home = calendar(country, region, years)
    country_of = {r["day"]: r["country"] for r in rows if r.get("country")}
    abroad = {c: calendar(c, "", years) for c in set(country_of.values()) if c != country}
    away_country = country
    holiday = []
    for d in days:
        if d in place_days and place_days[d]["travel"]:
            away_country = country_of.get(d, away_country)   # a day without a record: still where you were last
            holiday.append(d in (abroad.get(away_country, at_home)))
        else:
            away_country = country
            holiday.append(d in at_home)
    holiday = np.array(holiday)
    weekend = np.array([d.weekday() >= 5 for d in dates])
    between = np.array([(d.month, d.day) >= (12, 24) or (d.month, d.day) == (1, 1) for d in dates])
    out = {"days": len(days), "since": days[0], "country": country, "region": region,
           "holiday": effect(residual, holiday & ~weekend, weeks, rng, min_days=MIN_DAYS) if country else None,
           "weekend": effect(residual, weekend, weeks, rng, min_days=MIN_DAYS),
           "between": effect(residual, between, weeks, rng, min_days=MIN_DAYS)}
    vacation, short = trips(place_days)
    out["vacation_days"], out["short_days"] = len(vacation), len(short)
    out["vacation"] = _vacation(days, dates, pages, weeks, place_days, vacation, rng, effect)
    return out


def _vacation(days, dates, pages, weeks, place_days, vacation, rng, effect):
    known = [i for i, d in enumerate(days) if d in place_days]
    at_home = {dates[i]: pages[i] for i in known if not place_days[days[i]]["travel"]}
    index, residual = [], []
    for i in known:
        if place_days[days[i]]["travel"] and days[i] not in vacation:
            continue   # short trips are neither vacation nor home
        around = [at_home[d] for k in range(-AROUND, AROUND + 1) if (d := dates[i] + timedelta(days=k)) in at_home]
        if len(around) >= AROUND_MIN:
            index.append(i)
            residual.append(pages[i] - np.mean(around))
    if not index:
        return None
    mask = np.array([days[i] in vacation for i in index])
    return effect(np.array(residual), mask, weeks[index], rng, min_days=MIN_DAYS)


def report(r, line):
    """line: weather._line"""
    if not r or "weekend" not in r:
        return []
    where = "-".join(x for x in (r["country"], r["region"]) if x) or "Land unbekannt"
    return ["", f"Freie Tage ({r['days']} Tage seit {r['since']}, Feiertage: {where}):",
            line("Feiertage unter der Woche", r["holiday"]), line("Wochenende", r["weekend"]),
            line("Zwischen den Jahren (24.12. bis 1.1.)", r["between"]),
            line(f"Urlaub (ab {TRIP_DAYS} Reisetagen am Stück, gegen die Tage zuhause davor und danach)", r["vacation"]),
            f"- Bekannt: {r['vacation_days']} Urlaubstage, {r['short_days']} Tage auf Kurztrips. "
            "Ohne eingetragenen Lesestand verteilt captra die Seiten gleichmäßig auf die Lesetage, einzelne freie Tage zeigen sich dann kaum."]
