"""Weather, daylight and places against pages per day (weather.py)."""

import json
import sqlite3
import unittest
from datetime import date, timedelta

import numpy as np

import weather


def memory_d1():
    con = sqlite3.connect(":memory:")
    con.row_factory = sqlite3.Row
    con.execute("CREATE TABLE weather_months (place TEXT, month TEXT, data TEXT, checked INTEGER, PRIMARY KEY (place, month))")
    con.execute("CREATE TABLE day_places (profile TEXT, day TEXT, city TEXT, country TEXT, region TEXT, lat REAL, lon REAL, asn INTEGER)")

    def d1(sql, params=()):
        return [dict(r) for r in con.execute(sql, params).fetchall()]
    return d1


def days(first, n):
    d = date.fromisoformat(first)
    return [(d + timedelta(days=i)).isoformat() for i in range(n)]


def answer(start, end, rain=lambda d: 0.0):
    span = days(start, (date.fromisoformat(end) - date.fromisoformat(start)).days + 1)
    return {"daily": {"time": span, "temperature_2m_max": [10.0] * len(span), "temperature_2m_min": [2.0] * len(span),
                      "precipitation_sum": [rain(d) for d in span], "sunshine_duration": [3600.0 * 4] * len(span),
                      "daylight_duration": [3600.0 * 9] * len(span), "cloud_cover_mean": [80] * len(span)}}


class Places(unittest.TestCase):
    def test_home_travel_and_home_network(self):
        rows = [{"day": "2026-12-01", "lat": 52.5, "lon": 13.4, "asn": 3209},
                {"day": "2026-12-02", "lat": 52.5, "lon": 13.4, "asn": 3209},
                {"day": "2026-12-02", "lat": 52.5, "lon": 13.4, "asn": 9999},
                {"day": "2026-12-03", "lat": 48.1, "lon": 11.6, "asn": 9999}]
        w = weather.where(rows)
        self.assertEqual((w["home"], w["home_net"]), ("52.5,13.4", 3209))
        self.assertFalse(w["days"]["2026-12-01"]["travel"])
        self.assertTrue(w["days"]["2026-12-01"]["home_net"])
        self.assertTrue(w["days"]["2026-12-03"]["travel"])
        self.assertEqual(w["days"]["2026-12-03"]["place"], "48.1,11.6")

    def test_days_entered_by_hand_do_not_decide_home(self):
        # 65 days in Malta entered afterwards (no network number), one real record at home in Leipzig
        rows = [{"day": d, "lat": 35.9, "lon": 14.5, "asn": 0} for d in days("2026-10-10", 65)]
        rows.append({"day": "2026-12-14", "lat": 51.3, "lon": 12.4, "asn": 3320})
        w = weather.where(rows, until="2026-12-16")
        self.assertEqual(w["home"], "51.3,12.4")
        self.assertTrue(w["days"]["2026-10-10"]["travel"])
        self.assertIsNone(w["days"]["2026-10-10"]["home_net"])   # entered by hand: network unknown
        self.assertEqual(min(w["days"]), "2026-10-10")           # nothing before the first place
        self.assertFalse(w["days"]["2026-12-16"]["travel"])      # no record: still at the last place
        self.assertIsNone(w["days"]["2026-12-16"]["home_net"])

    def test_gap_keeps_last_place(self):
        rows = [{"day": "2026-12-01", "lat": 52.5, "lon": 13.4, "asn": 1},
                {"day": "2026-12-03", "lat": 48.1, "lon": 11.6, "asn": 2},
                {"day": "2026-12-06", "lat": 52.5, "lon": 13.4, "asn": 1}]
        w = weather.where(rows)
        self.assertEqual([w["days"][d]["travel"] for d in days("2026-12-01", 6)], [False, False, True, True, True, False])


class Weather(unittest.TestCase):
    def test_months_fetched_once_when_final(self):
        d1 = memory_d1()
        calls = []

        def get(place, start, end):
            calls.append((start, end))
            return answer(start, end)
        now = 1_800_000_000_000   # 2027-01-15
        w = weather.weather(d1, "52.5,13.4", "2026-11-03", "2026-12-20", "2027-01-15", now, get)
        self.assertEqual(calls, [("2026-11-01", "2026-12-31")])
        self.assertEqual(w["2026-11-03"], [10.0, 2.0, 0.0, 4.0, 9.0, 80])
        weather.weather(d1, "52.5,13.4", "2026-11-03", "2026-12-20", "2027-01-15", now, get)
        self.assertEqual(len(calls), 1)   # both months final: read from the table


class Measure(unittest.TestCase):
    def test_rain_effect_found_season_ignored(self):
        span = days("2025-01-01", 365)
        rainy = lambda d: date.fromisoformat(d).toordinal() % 3 == 0
        season = lambda d: 30 if d[5:7] in ("01", "02", "12") else 10   # more in winter: not a weather effect
        rng = np.random.default_rng(3)
        reading = [[d, season(d) + (8 if rainy(d) else 0) + rng.normal(0, 3)] for d in span]
        wx = {d: [10, 2, 5.0 if rainy(d) else 0.0, 4, 9, 80] for d in span}
        r = weather.measure(reading, wx, {})
        self.assertTrue(r["rain"]["real"])
        self.assertAlmostEqual(r["rain"]["pages"], 8, delta=1.5)
        self.assertNotIn("travel", r)
        self.assertTrue(any("echter Zusammenhang" in line for line in weather.report(r)))
        self.assertIn("(24.12. bis 1.1.): −1,5 Seiten/Tag (90 %: -2,5 bis 0,5;", weather._line("Zwischen den Jahren (24.12. bis 1.1.)",
                      {"pages": -1.5, "low": -2.5, "high": 0.5, "days": 15, "other": 90, "real": False}))

    def test_few_days_are_no_real_connection(self):
        rng = np.random.default_rng(1)
        residual = rng.normal(0, 1, 400)
        mask = np.zeros(400, dtype=bool)
        mask[::25] = True   # 16 days
        residual[mask] -= 5
        self.assertFalse(weather.effect(residual, mask, np.arange(400) // 7, rng, min_days=15)["real"])
        mask[::8] = True
        residual[mask] -= 5
        self.assertTrue(weather.effect(residual, mask, np.arange(400) // 7, rng, min_days=15)["real"])

    def test_no_effect_in_noise(self):
        span = days("2025-01-01", 365)
        rng = np.random.default_rng(5)
        reading = [[d, 20 + rng.normal(0, 5)] for d in span]
        wx = {d: [10 + rng.normal(0, 5), 2, rng.choice([0.0, 3.0]), rng.choice([2.0, 8.0]), 9, 80] for d in span}
        r = weather.measure(reading, wx, {})
        self.assertFalse(r["rain"]["real"] and r["sun"]["real"])

    def test_run_starts_on_first_place(self):
        d1 = memory_d1()
        for d in days("2026-10-10", 65):
            d1("INSERT INTO day_places VALUES ('p', ?, 'Malta', 'MT', '', 35.9, 14.5, 0)", [d])
        reading = [[d, 20] for d in days("2026-01-01", 347)]
        got = []

        def get(place, start, end):
            got.append(start)
            return answer(start, end)
        r = weather.run(d1, {"profile": "p", "reading_days": reading, "today": "2026-12-14"}, get=get)
        self.assertEqual(r["since"], "2026-10-10")
        self.assertEqual(r["days"], 65)
        self.assertTrue(all(s >= "2026-10-01" for s in got))
        self.assertIn("seit 2026-10-10", "\n".join(weather.report(r)))

    def test_run_without_places(self):
        self.assertIn("note", weather.run(memory_d1(), {"profile": "p", "reading_days": [], "today": "2026-12-14"}))


if __name__ == "__main__":
    unittest.main()
