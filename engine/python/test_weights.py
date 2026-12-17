"""Measured weights for favourites and classics (weights.py)."""
import unittest

import numpy as np

import weights as W
from time_travel import _similar_to_favorites


def book(dna, stars=None, read_at=None, added=None, key="x"):
    return {"key": key, "dna_v": np.array(dna, dtype=float), "stars": stars, "read_at": read_at, "added": added,
            "hc": {}, "klassiker": False}


class CloseToFavoritesTest(unittest.TestCase):
    def setUp(self):
        # only the nearest favourite counts here, so that a weight can change which one is nearest
        self.most_similar, W.MOST_SIMILAR = W.MOST_SIMILAR, 1
        self.before = [book([1, 1], 5), book([5, 5], 4), book([3, 3], 2)]
        self.shelf = [book([1.6, 1.6], key="near five"), book([4.5, 4.5], key="near four"), book([3, 1], key="between")]

    def tearDown(self):
        W.MOST_SIMILAR = self.most_similar

    def test_all_weights_one_is_todays_rule(self):
        import time_travel
        old, time_travel.MOST_SIMILAR = time_travel.MOST_SIMILAR, 1
        try:
            today = _similar_to_favorites(self.before, self.shelf, "dna_v")
        finally:
            time_travel.MOST_SIMILAR = old
        mine = W.close_to_favorites(self.before, self.shelf)
        self.assertEqual(list(np.argsort(today)), list(np.argsort(mine)))

    def test_five_stars_count_more(self):
        p = W.close_to_favorites(self.before, self.shelf)
        self.assertLess(p[0], p[1], "unweighted: the book nearer to a favourite wins")
        p = W.close_to_favorites(self.before, self.shelf, five=3.0)
        self.assertGreater(p[0], p[1], "weighted: near the 5-star book wins")

    def test_saved_books_count_as_favorites_only_with_weight(self):
        saved = [np.array([3.0, 1.0])]
        without = W.close_to_favorites(self.before, self.shelf, saved=saved, saved_weight=0.0)
        with_saved = W.close_to_favorites(self.before, self.shelf, saved=saved, saved_weight=1.0)
        self.assertEqual(without[2], W.close_to_favorites(self.before, self.shelf)[2])
        self.assertGreater(with_saved[2], without[2])

    def test_weight_between_four_and_five_stars(self):
        self.assertEqual(W.favorite_weight(4, 3.0), 1.0)
        self.assertEqual(W.favorite_weight(4.5, 3.0), 2.0)
        self.assertEqual(W.favorite_weight(5, 3.0), 3.0)


class ChooseTest(unittest.TestCase):
    def test_first_half_picks_second_half_checks(self):
        hits = {"today": [1, 1, 1, 1], "better": [2, 2, 2, 2], "lucky": [5, 0, 0, 0]}
        c = W.choose(hits, "today")
        self.assertEqual(c["chosen"], "lucky")
        self.assertFalse(c["used"], "won the first half by luck, lost the check")
        c = W.choose({"today": [1, 1, 1, 1], "better": [3, 3, 3, 3]}, "today")
        self.assertEqual((c["chosen"], c["used"]), ("better", True))
        c = W.choose({"today": [1, 1, 1, 1], "a bit": [2, 2, 2, 2]}, "today")
        self.assertEqual((c["chosen"], c["used"]), ("a bit", False), "two more in the check is still chance")

    def test_tie_keeps_today(self):
        c = W.choose({"other": [2, 2], "today": [2, 2]}, "today")
        self.assertEqual(c["chosen"], "today")
        self.assertFalse(c["used"])


class MeasureTest(unittest.TestCase):
    def test_book_saved_before_the_cut_off_is_no_hit(self):
        self.assertTrue(W.saved_on(book([1, 1], 5, read_at="2026-05-01", added="2026-01-01"), "2026-03-01"))
        self.assertFalse(W.saved_on(book([1, 1], 5, read_at="2026-05-01", added="2026-04-01"), "2026-03-01"))
        self.assertFalse(W.saved_on(book([1, 1], 5, read_at="2026-02-01", added="2026-01-01"), "2026-03-01"), "already read")

    def test_measure_counts_per_cut_off(self):
        shelf = [book([1, 1], 5, read_at="2026-01-01", key="a"), book([5, 5], 4, read_at="2026-01-02", key="b"),
                 book([1.2, 1.2], 5, read_at="2026-06-01", key="later liked"),
                 book([1.1, 1.1], 5, read_at="2026-06-02", added="2025-12-01", key="saved early")]
        hits = W.measure(shelf, ["2026-03-01"])
        self.assertEqual(hits["favorites"][(1.0, 0.0)], [1], "the saved book is not on the shelf of suggestions")
        self.assertEqual(set(hits["fame"]), set(W.FAME))


class WeightsTest(unittest.TestCase):
    def test_whole_profile(self):
        from test_time_travel import library
        from time_travel import time_travel
        inp, _ = library()
        z = time_travel(inp, {}, None)
        w = W.weights(inp, {}, z["order"])
        self.assertEqual(set(w), {"five", "saved", "fame", "order", "check"})
        self.assertEqual(w["check"]["cutoffs"], len(z["cutoffs"]))
        for part in ("favorites", "fame", "order"):
            c = w["check"][part]
            self.assertEqual(c["used"], c["second"] >= c["today_second"] + W.MARGIN and w[part if part != "favorites" else "five"] is not None)

    def test_too_few_books_keeps_today(self):
        self.assertEqual(W.weights({"books": [], "candidates": []}), {**W.TODAY, "check": None})

    def test_lanes_follow_the_lane_order_when_measured_better(self):
        import lanes
        from test_compute import inp
        e = inp(60)
        today = lanes.lanes(e)
        measured = lanes.lanes(e, time_travel={"weights": {**W.TODAY, "order": "tie", "five": 2.0}})
        self.assertEqual(measured["weights"]["order"], "tie")
        self.assertEqual(lanes.lanes(e, time_travel={"weights": {**W.TODAY, "order": "estimate"}})["weights"]["order"], "estimate")
        self.assertEqual(today["weights"], W.TODAY)
        self.assertEqual({w["id"] for w in today["lanes"]}, {w["id"] for w in measured["lanes"]})


    def test_tie_order_lets_the_estimate_decide_only_among_near_equal_books(self):
        from time_travel import tie_order
        # the lane's points: 10 and 9.9 are near-equal, 5 is far behind; stars would put the last first
        self.assertEqual(tie_order([10, 9.9, 5], [3.0, 4.5, 5.0]), [1, 0, 2])
        self.assertEqual(tie_order([1, 1, 1], [3.0, 4.0, 3.5]), [1, 2, 0])


if __name__ == "__main__":
    unittest.main()
