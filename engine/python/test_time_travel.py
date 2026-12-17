"""Time-travel test: who can take part, and a fair chance for methods that see only part of the shelf."""
import random
import unittest

import numpy as np

from time_travel import build_shelf, factor, time_travel


def library(seed=4, online=True, content_for_pool=0.0):
    """300 books: the reader likes high values on one axis; fingerprints for all own books, part of the pool."""
    rng = random.Random(seed)
    books, candidates, content = [], [], {}
    for i in range(300):
        taste = rng.uniform(1, 5)
        axes = [3, 3, 3, 3, 3, 3, taste, 3]
        hc = {"id": i, "rating": rng.uniform(3, 4.5), "ratings": 100} if online else {}
        if taste > 3.2 and i < 200:
            books.append({"key": f"b{i}", "title": f"B{i}", "shelf": "read", "stars": 5 if taste > 4 else 4,
                          "date_read": f"20{20 + i // 40}-{i % 12 + 1:02d}-{i % 27 + 1:02d}",
                          "dna": {"axes": axes}, "hc": hc, "pages": 300})
            content[f"b{i}"] = [rng.uniform(-1, 1) for _ in range(4)]
        else:
            candidates.append({"key": f"k{i}", "title": f"K{i}", "dna": {"axes": axes}, "hc": hc, "pages": 300})
            if rng.random() < content_for_pool:
                content[f"k{i}"] = [rng.uniform(-1, 1) for _ in range(4)]
    return {"books": books, "candidates": candidates}, content


class TimeTravelTest(unittest.TestCase):
    def test_books_without_online_rating_take_part(self):
        inp, _ = library(online=False)
        self.assertEqual(len(build_shelf(inp, {})), len(inp["books"]) + len(inp["candidates"]))
        z = time_travel(inp, {}, None)
        self.assertTrue(z["cutoffs"])
        names = {m["name"] for m in z["methods"]}
        self.assertIn("Buch-DNA nah an deinen Lieblingen", names)
        self.assertNotIn("Online-Bewertung", names)   # nothing to judge

    def test_counts_first_shown_by_lane_order_and_by_estimate(self):
        inp, _ = library()
        z = time_travel(inp, {}, None)
        self.assertEqual(set(z["order"]), {"lane", "tie", "estimate"})
        self.assertEqual(len(z["order"]["lane"]), len(z["cutoffs"]))
        # the DNA lane knows the taste axis, the estimate only the random online rating
        self.assertGreater(sum(z["order"]["lane"]), sum(z["order"]["estimate"]))

    def test_says_why_it_cannot_run(self):
        inp, _ = library()
        inp["books"] = inp["books"][:30] + [dict(b, date_read="") for b in inp["books"][30:60]]
        z = time_travel(inp, {}, None)
        self.assertEqual(z["skipped"], {"read": 60, "dated": 30, "with_dna": 30, "needed": 80})
        from compute import time_travel_report
        text = "\n".join(time_travel_report(z))
        self.assertIn("noch nicht möglich", text)
        self.assertIn("da sind 30", text)

    def test_content_compared_with_chance_among_books_with_fingerprint(self):
        # random fingerprints know nothing: a fair factor stays near 1, the whole-shelf chance would make it look great
        inp, content = library(content_for_pool=0.5)
        z = time_travel(inp, content, None)
        m = next(m for m in z["methods"] if m["name"] == "Inhalt ähnlich zu deinen Lieblingen")
        rng = next(m for m in z["methods"] if m["name"].startswith("Zufall"))
        self.assertGreater(m["chance"], rng["liked"] * 1.5)
        self.assertLess(factor(m, z["methods"]), m["liked"] / rng["liked"])
        self.assertNotIn("chance", next(m for m in z["methods"] if m["name"].startswith("Buch-DNA")))
        from compute import time_travel_report
        self.assertIn("¹ verglichen mit dem Zufall", "\n".join(time_travel_report(z)))

    def test_factor(self):
        methods = [{"name": "Zufall (zum Vergleich)", "liked": 0.02}, {"name": "A", "liked": 0.1},
                   {"name": "B", "liked": 0.1, "chance": 0.05}]
        self.assertAlmostEqual(factor(methods[1], methods), 5.0)
        self.assertAlmostEqual(factor(methods[2], methods), 2.0)
        self.assertTrue(np.isclose(factor(methods[0], methods), 1.0))


if __name__ == "__main__":
    unittest.main()
