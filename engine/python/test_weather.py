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
    con.execute("CREATE TABLE day_places (profile TEXT, day TEXT, city TEXT, country TEXT, lat REAL, lon REAL, asn INTEGER)")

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

    def test_no_effect_in_noise(self):
        span = days("2025-01-01", 365)
        rng = np.random.default_rng(5)
        reading = [[d, 20 + rng.normal(0, 5)] for d in span]
        wx = {d: [10 + rng.normal(0, 5), 2, rng.choice([0.0, 3.0]), rng.choice([2.0, 8.0]), 9, 80] for d in span}
        r = weather.measure(reading, wx, {})
        self.assertFalse(r["rain"]["real"] and r["sun"]["real"])

    def test_run_without_places(self):
        self.assertIn("note", weather.run(memory_d1(), {"profile": "p", "reading_days": [], "today": "2026-12-14"}))


if __name__ == "__main__":
    unittest.main()
