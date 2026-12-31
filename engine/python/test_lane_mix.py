"""Lanes weighed between your own time-travel test and the other profiles (lane_mix.py)."""
import math
import unittest

import lane_mix
from time_travel import time_travel
from test_time_travel import library


def test_with(hits, expected, cuts=6):
    """A time-travel result with one lane "A": hits liked books, expected by chance, spread over cut-offs"""
    rows = [[c, hits // cuts + (1 if c < hits % cuts else 0), expected / cuts] for c in range(cuts)]
    return {"cutoffs": [f"2026-0{c + 1}-01" for c in range(cuts)],
            "methods": [{"name": "A", "cuts": rows}, {"name": "Zufall (zum Vergleich)", "cuts": []}]}


class LaneMixTest(unittest.TestCase):
    def test_own_value_with_half_hit(self):
        o = lane_mix.own(test_with(9, 1.5))["A"]
        self.assertAlmostEqual(math.exp(o["log"]), 9.5 / 2.0)
        self.assertAlmostEqual(o["se"], 1 / math.sqrt(9.5))
        self.assertNotIn("Zufall (zum Vergleich)", lane_mix.own(test_with(9, 1.5)))
        self.assertGreater(lane_mix.own(test_with(0, 0.5))["A"]["log"], -math.inf)   # 0 hits is not "useless"

    def test_few_hits_lean_on_the_group_many_hits_on_yourself(self):
        group = [lane_mix.own(test_with(40, 4)), lane_mix.own(test_with(36, 4))]   # others: about 9×
        few = lane_mix.mix(lane_mix.own(test_with(0, 0.3)), lane_mix.group(group))["A"]
        many = lane_mix.mix(lane_mix.own(test_with(60, 30)), lane_mix.group(group))["A"]
        self.assertLess(few["weight"], 0.5)
        self.assertGreater(few["factor"], 3)          # pulled up towards the others
        self.assertGreater(many["weight"], 0.6)
        self.assertLess(many["factor"], 4)            # stays close to the own 2×
        self.assertLess(many["own_low"], many["own"])
        self.assertLess(many["own"], many["own_high"])

    def test_without_group_or_own_test(self):
        alone = lane_mix.mix(lane_mix.own(test_with(10, 2)), {})["A"]
        self.assertEqual(alone["weight"], 1.0)
        self.assertNotIn("group", alone)
        new = lane_mix.mix({}, lane_mix.group([lane_mix.own(test_with(10, 2))]))["A"]
        self.assertEqual(new["weight"], 0.0)
        self.assertAlmostEqual(new["factor"], round(10.5 / 2.5, 2))

    def test_never_in_its_own_group(self):
        tests = {"person-1": test_with(30, 3), "person-2": test_with(2, 2), "person-3": {"skipped": {}}}
        mixed = lane_mix.mix_all(tests)
        self.assertAlmostEqual(mixed["person-1"]["A"]["group"], round(2.5 / 2.5, 2))
        self.assertEqual(mixed["person-3"]["A"]["profiles"], 2)   # no own test: both others
        self.assertEqual(mixed["person-3"]["A"]["weight"], 0.0)
        # own test → only that orders the lanes; group only for profiles without one
        self.assertAlmostEqual(mixed["person-1"]["A"]["factor"], mixed["person-1"]["A"]["own"])
        self.assertEqual(mixed["person-1"]["A"]["weight"], 1.0)
        self.assertAlmostEqual(mixed["person-3"]["A"]["factor"], round(math.exp(
            (math.log(30.5 / 3.5) + math.log(2.5 / 2.5)) / 2), 2), places=1)
        weighed = lane_mix.mix_all(tests, weighed=True)
        self.assertLess(weighed["person-1"]["A"]["weight"], 1.0)
        both = {"person-1": {"cutoffs": [], "methods": [{"name": "B", "cuts": [[0, 3, 1.0]]}]}, "person-2": test_with(5, 1)}
        self.assertIsNone(lane_mix.mix_all(both)["person-1"]["A"]["factor"])   # lane not in my own test: unmeasured

    def test_spread_measured_over_all_lanes(self):
        alike = [{"A": {"log": 1.0, "se": 0.1}, "B": {"log": 0.0, "se": 0.1}},
                 {"A": {"log": 1.1, "se": 0.1}, "B": {"log": 0.1, "se": 0.1}}]
        apart = [{"A": {"log": 2.0, "se": 0.1}, "B": {"log": -1.0, "se": 0.1}},
                 {"A": {"log": -0.5, "se": 0.1}, "B": {"log": 1.5, "se": 0.1}}]
        self.assertEqual(lane_mix.spread(alike), lane_mix.SPREAD_MIN)
        self.assertGreater(lane_mix.spread(apart), 1.5)
        self.assertEqual(lane_mix.spread([alike[0]]), lane_mix.SPREAD_MIN)   # one profile says nothing
        # profiles far apart: a lane with no own hit is pulled to the others much less
        mine = lane_mix.own(test_with(0, 0.7))
        others = [lane_mix.own(test_with(40, 4)), lane_mix.own(test_with(36, 4))]
        near = lane_mix.mix(mine, lane_mix.group(others, lane_mix.SPREAD_MIN))["A"]
        far = lane_mix.mix(mine, lane_mix.group(others, 1.5))["A"]
        self.assertGreater(far["weight"], near["weight"])
        self.assertLess(far["factor"], near["factor"])

    def test_check_and_report_on_real_tests(self):
        tests = {f"person-{i}": time_travel(library(seed=i)[0], {}, None) for i in (1, 2, 3)}
        checked = lane_mix.check(tests)
        self.assertEqual(set(checked), set(tests))
        self.assertTrue(all(-1 <= v <= 1 for c in checked.values() for k, v in c.items() if k != "lanes" and v is not None))
        mixed = lane_mix.mix_all(tests)
        from check_report import time_travel_table
        text = "\n".join(time_travel_table([{"profile": p, "time_travel": tests[p], "lane_mix": mixed[p], "lane_check": checked[p]} for p in tests]))
        self.assertIn("| Prüfung eigene / andere / gemischt |", text)
        self.assertRegex(text, r"\d× \(\d+,\d–\d+,\d\)")
        import lanes
        inp = library(seed=1)[0]
        inp["today"] = "2026-12-14"
        result = lanes.lanes(inp, {}, None, tests["person-1"], mixed["person-1"])
        measured = [w for w in result["lanes"] if w.get("measured")]
        self.assertTrue(measured)
        self.assertIn("weight", measured[0]["measured"])


if __name__ == "__main__":
    unittest.main()
