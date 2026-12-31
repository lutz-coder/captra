"""The compact tables of the check report (check_report.py)."""

import random
import unittest

import check_report
from compute import compute_profile
from lanes import lanes
from test_compute import inp


def result(profile, count):
    random.seed(1)
    e = inp(count)
    e["profile"] = profile
    return {**compute_profile(e), "lanes": lanes(e)}


class CheckReport(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.results = [result("anna-1a2b", 150), result("ben-3c4d", 20)]

    def test_one_row_or_column_per_profile(self):
        text = check_report.report(self.results)
        self.assertRegex(text, r"\| Profil \|.*\n\|.*\n\| anna \|.*\n\| ben \|")
        self.assertIn("| Weg | anna | ben |", text)
        self.assertNotIn("### Vorschläge von", text)

    def test_every_row_has_as_many_cells_as_the_head(self):
        width = None
        for line in check_report.report(self.results).split("\n"):
            if not line.startswith("|"):
                width = None
                continue
            width = width or line.count("|")
            self.assertEqual(line.count("|"), width, line)

    def test_lanes_written_out_only_for_the_admin(self):
        text = check_report.report(self.results, full=["anna-1a2b"])
        self.assertIn("### Vorschläge von anna", text)
        self.assertNotIn("### Vorschläge von ben", text)

    def test_facts_name_errors_and_main_numbers(self):
        broken = {**self.results[0], "weather": {"error": "HTTP 500"}, "wege_gespeichert": False}
        f = check_report.facts([broken, self.results[1]], "Gemini 429")
        self.assertEqual(f["errors"], ["anna: Wetter: HTTP 500", "anna: Wege nicht gespeichert", "Inhalts-Fingerabdrücke: Gemini 429"])
        self.assertEqual(f["profiles"]["anna-1a2b"]["Schätzung"], self.results[0]["model"])

    def test_a_profile_with_too_few_reading_days(self):
        few = {**self.results[1], "weather": {"recorded": 3, "days_off": {"days": 12}}}
        failed = []
        text = check_report.report([self.results[0], few], failed=failed)
        self.assertEqual(failed, [])
        self.assertRegex(text, r"\| Lesetage, davon mit Ort / Urlaub \|.* 12, 3 / 0 \|")

    def test_a_broken_table_leaves_the_rest_and_is_named(self):
        broken = {**self.results[0], "weather": {"rain": {"pages": 1}}}
        failed = []
        text = check_report.report([broken], full=["anna-1a2b"], failed=failed)
        self.assertIn("### Vorschläge von anna", text)   # comes after the broken table
        self.assertNotIn("**Wetter und freie Tage**", text)
        self.assertEqual(check_report.facts([broken], failed=failed)["errors"], ["Bericht, weather_table: KeyError 'low'"])


if __name__ == "__main__":
    unittest.main()
