"""Holidays, weekends and vacation against pages per day (days_off.py)."""

import unittest
from datetime import date, timedelta

import numpy as np

import days_off
import weather
from check_report import weather_table

HOME = {"city": "Leipzig", "country": "DE", "region": "SN", "lat": 51.3, "lon": 12.4, "asn": 3320}
MALTA = {"city": "Valletta", "country": "MT", "region": "", "lat": 35.9, "lon": 14.5, "asn": 1}


def days(first, n):
    d = date.fromisoformat(first)
    return [(d + timedelta(days=i)).isoformat() for i in range(n)]


def measure(reading, rows):
    w = weather.where(rows, until=reading[-1][0])
    return days_off.measure(reading, w["days"], rows, w["home"], weather.place_key, weather.effect)


class DaysOff(unittest.TestCase):
    def test_holidays_of_the_federal_state(self):
        saxony = days_off.calendar("DE", "SN", [2026])
        self.assertIn("2026-11-18", saxony)   # Buß- und Bettag: only in Saxony
        self.assertNotIn("2026-11-18", days_off.calendar("DE", "", [2026]))
        self.assertIn("2026-12-25", days_off.calendar("DE", "unknown", [2026]))
        self.assertEqual(days_off.calendar("", "", [2026]), set())

    def test_weekend_effect_found_and_holidays_need_no_place_records(self):
        rng = np.random.default_rng(2)
        free = days_off.calendar("DE", "SN", range(2023, 2027))
        reading = [[d, 20 + (10 if date.fromisoformat(d).weekday() >= 5 else 0) + (15 if d in free else 0) + rng.normal(0, 3)]
                   for d in days("2023-01-01", 1400)]
        r = measure(reading, [{**HOME, "day": "2026-10-30"}])
        self.assertTrue(r["weekend"]["real"])
        self.assertAlmostEqual(r["weekend"]["pages"], 10, delta=2)
        self.assertTrue(r["holiday"]["real"])
        self.assertIsNone(r["vacation"])
        text = "\n".join(weather_table([{"profile": "person-1", "weather": {"days_off": r}}]))
        self.assertIn("**echt**", text)
        self.assertNotIn("| Urlaub |", text, "too few days: no row")

    def test_vacation_is_compared_with_the_days_around_it(self):
        # a whole month away: against its own month it would show nothing
        rows = [{**HOME, "day": d} for d in days("2026-06-01", 61)] + [{**MALTA, "day": d} for d in days("2026-08-01", 31)] \
            + [{**HOME, "day": d} for d in days("2026-09-01", 61)]
        rng = np.random.default_rng(4)
        away = set(days("2026-08-01", 31))
        reading = [[d, (45 if d in away else 20) + rng.normal(0, 4)] for d in days("2026-06-01", 153)]
        r = measure(reading, rows)
        self.assertEqual((r["vacation_days"], r["short_days"]), (31, 0))
        self.assertTrue(r["vacation"]["real"])
        self.assertAlmostEqual(r["vacation"]["pages"], 25, delta=3)

    def test_short_trips_are_no_vacation(self):
        place_days = {d: {"travel": d in ("2026-06-03", "2026-06-04")} for d in days("2026-06-01", 10)}
        self.assertEqual(days_off.trips(place_days), (set(), {"2026-06-03", "2026-06-04"}))


if __name__ == "__main__":
    unittest.main()
