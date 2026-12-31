"""Tests for the Python engine. Run on GitHub before every run:
python -m unittest discover -s engine/python -p "test_*.py"
"""

import random
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from features import author_mean, table  # noqa: E402
from compute import friends_of, report, compute_profile, percent, suggestions  # noqa: E402

AXES = ["weight", "tempo", "focus", "style", "mood", "humor", "fantasy", "language"]


def inp(count=150, signal=True):
    """Made-up library: the fantastic and humour are liked (if signal), the rest is chance."""
    rng = random.Random(7)
    books = []
    for i in range(count):
        axes = [round(rng.uniform(1, 5), 1) for _ in AXES]
        stars = 3.5 + (0.45 * (axes[6] - 3) + 0.3 * (axes[5] - 3) if signal else 0) + rng.gauss(0, 0.3)
        books.append({"id": str(i), "title": f"Buch {i}", "author": f"Autorin {i % 40}", "shelf": "read",
                        "stars": max(1, min(5, round(stars))), "date_read": f"20{15 + i // 20:02d}-{i % 12 + 1:02d}-01",
                        "pages": 300, "year": 2000, "format": "book", "language": "de", "series_number": 0,
                        "dna": {"axes": axes, "tags": ["fantasy"] if axes[6] > 3.5 else []}, "hc": None})
    candidates = [{"key": f"k{i}", "title": f"Kandidat {i}", "author": f"Neue {i}", "source": "pool", "pages": 300, "year": 2020,
                   "languages": ["de"], "series_ok": True, "saved": False,
                   "dna": {"axes": [3, 3, 3, 3, 3, 1 + i % 5, 1 + i % 5, 3], "tags": []}, "hc": None} for i in range(12)]
    return {"profile": "test", "today": "2026-12-01", "axes": AXES, "tags": ["fantasy"], "books": books, "candidates": candidates}


class Since321(unittest.TestCase):
    """Python also computes the wish list, "Passt das zu dir?" and the reading profile (wege.py)"""

    def test_wishlist_fit_profile(self):
        from lanes import lanes
        e = inp(120)
        e["books"][-1]["shelf"] = "currently-reading"
        e["books"][-1]["stars"] = None
        e["candidates"][0]["source"] = "tbr"
        e["candidates"][1]["saved"] = True
        w = lanes(e)
        st = w["stack"]
        self.assertEqual({b["key"] for b in st["all_items"]}, {"k0", "k1"})
        self.assertTrue(st["now"])
        self.assertTrue(all("%" not in b["reason"] for b in st["all_items"]))
        reading_now = [b for b in w["fits"] if not b["finished"]]
        finished = [b for b in w["fits"] if b["finished"]]
        self.assertEqual(len(reading_now), 1)
        self.assertEqual(reading_now[0]["id"], e["books"][-1]["id"])
        self.assertTrue(finished and all("your" in b and "correct" in b for b in finished))
        p = w["profile"]
        self.assertTrue(any(x["word"] == "fantasy" for x in p["likes"]))   # in the made-up library the fantastic is liked


class Since3216(unittest.TestCase):
    def test_same_hardcover_id_as_read_book_is_dropped(self):
        from lanes import shelf
        e = inp(60)
        e["books"][0]["hc"] = {"id": 777}
        e["candidates"][2]["hc"] = {"id": 777}
        _, candidates = shelf(e)
        self.assertNotIn("k2", [k["key"] for k in candidates])

    def test_series_name_with_later_volume_is_not_a_book(self):
        from lanes import shelf
        e = inp(60)
        e["books"][0]["title"] = "Der hohe Lord (Die Gilde der Schwarzen Magier, #3)"
        e["candidates"][4]["title"] = "Die Gilde der Schwarzen Magier"
        e["candidates"][4]["series_number"] = 3
        _, candidates = shelf(e)
        self.assertNotIn("k4", [k["key"] for k in candidates])


class OtherEditionOfReadBookTest(unittest.TestCase):
    """A book you read must not come back as another edition: same series volume, or same German title."""

    def test_same_volume_other_language_is_dropped(self):
        from lanes import shelf
        e = inp(60)
        e["books"][0].update(title="Wir Kinder aus Bullerbü", author="Astrid Lindgren", series_name="Bullerbü", series_number=2)
        e["candidates"][2].update(title="Mera om oss barn i Bullerbyn", author="Astrid Lindgren",
                                  series_name="bullerbü", series_number=2)
        e["candidates"][3].update(title="Bara roligt i Bullerbyn", author="Astrid Lindgren", series_name="Bullerbü", series_number=3)
        _, candidates = shelf(e)
        keys = [k["key"] for k in candidates]
        self.assertNotIn("k2", keys)
        self.assertIn("k3", keys, "the next volume stays")

    def test_same_german_title_is_dropped(self):
        from lanes import shelf
        e = inp(60)
        e["books"][0].update(title="Wir Kinder aus Bullerbü", author="Astrid Lindgren")
        e["candidates"][2].update(title="Alla vi barn i Bullerbyn", author="Astrid Lindgren",
                                  titles={"de": "Wir Kinder aus Bullerbü: Gesamtausgabe"})
        e["candidates"][3].update(title="Die Kinder aus Bullerbü", author="Astrid Lindgren")
        _, candidates = shelf(e)
        keys = [k["key"] for k in candidates]
        self.assertNotIn("k2", keys)
        self.assertIn("k3", keys, "another book with a similar title stays")

    def test_book_the_app_counts_as_read_under_another_title_is_dropped(self):
        from lanes import shelf
        e = inp(60)
        e["known_elsewhere"] = ["k2"]
        _, candidates = shelf(e)
        self.assertNotIn("k2", [k["key"] for k in candidates])
        self.assertEqual(shelf.other_title, [e["candidates"][2]["title"]])


class Since41(unittest.TestCase):
    def test_series_name_as_volume_one_is_dropped_when_you_read_the_series(self):
        from lanes import shelf, series_entry_check, _entry
        e = inp(60)
        e["books"][0]["title"] = "Die Rebellin (Die Gilde der Schwarzen Magier, #1)"
        e["candidates"][4]["title"] = "Die Gilde der Schwarzen Magier"
        e["candidates"][4]["series_number"] = 1   # Hardcover gives the series name volume 1
        e["candidates"][4]["source"] = "tbr"      # also on the wish list
        _, candidates = shelf(e)
        self.assertNotIn("k4", [k["key"] for k in candidates])
        self.assertTrue(series_entry_check(e)(_entry(e["candidates"][4])))
        # a series you have not read: volume 1 with the series name stays ("Eragon")
        e["candidates"][5]["title"] = "Eragon"
        e["candidates"][5]["series_number"] = 1
        e["candidates"].append({**e["candidates"][5], "key": "e2", "work": "e2", "title": "Eldest (Eragon, #2)"})
        self.assertFalse(series_entry_check(e)(_entry(e["candidates"][5])))


class Since3215(unittest.TestCase):
    def test_series_only_is_dropped_and_reported(self):
        from lanes import shelf
        e = inp(60)
        e["series_only"] = ["k3"]
        _, candidates = shelf(e)
        self.assertNotIn("k3", [k["key"] for k in candidates])
        self.assertIn("Kandidat 3", shelf.series_names_titles)


class Since3214(unittest.TestCase):
    def test_spotify_report_counts_saved_list(self):
        from compute import spotify_report
        e = {"spotify": True, "lanes": {"lanes": [{"books": [{"spotify": {"match_kind": "album"}}, {"spotify": {}}]}],
                                         "stack": {"all_items": [{"spotify": {"match_kind": "album"}}, {"spotify": {}}, {"spotify": {}}]}}}
        row = spotify_report(e)[1]
        self.assertIn("1 von 2 geprüften Büchern aus den Wegen", row)
        self.assertIn("von deiner Merkliste 1 von 3", row)


class Since4135(unittest.TestCase):
    def test_spotify_audiobooks_only_estimated(self):
        from lanes import lanes
        e = inp(120)
        e["candidates"][1]["source"] = "spotify"
        w = lanes(e)
        all_items = [b["key"] for lane in w["lanes"] for b in lane["books"] + lane.get("more", [])]
        self.assertNotIn("k1", all_items, "not in the lanes (own row in the app)")
        self.assertIn("k1", w["spotify"])
        self.assertIsInstance(w["spotify"]["k1"], float)

    def test_next_volumes_in_the_report(self):
        # what became of the next volumes of your series (engine/next_volumes.mjs), with the reason
        from lanes import lanes, report
        e = inp(120)
        e["next_volumes_dropped"] = [{"title": "Band 3", "why": "gleiche Buch-DNA wie ein Buch von dir"}]
        w = lanes(e)
        self.assertEqual(w["next_volumes"][0], {"title": "Band 3", "why": "gleiche Buch-DNA wie ein Buch von dir"})
        self.assertIn("Band 3 (gleiche Buch-DNA wie ein Buch von dir)", "\n".join(report(w)))

    def test_estimate_numbers_for_the_app(self):
        # "Wie wird das berechnet?" on Vorschläge shows your deviation and average (stats/rec_formulas.js)
        from lanes import lanes
        n = lanes(inp(120))["estimate"]
        self.assertEqual(set(n), {"deviation", "mean", "online_books"})
        self.assertGreaterEqual(n["online_books"], 0)
        self.assertTrue(1 <= n["mean"] <= 5)


class Since3213(unittest.TestCase):
    def test_wishlist_not_in_lanes_and_more_to_load(self):
        from lanes import lanes
        e = inp(120)
        e["candidates"][0]["source"] = "tbr"
        w = lanes(e)
        self.assertTrue(w["lanes"])
        all_items = [b["key"] for lane in w["lanes"] for b in lane["books"] + lane.get("more", [])]
        self.assertNotIn("k0", all_items)
        for lane in w["lanes"]:
            self.assertIn("more", lane)
            keys = [b["key"] for b in lane["books"] + lane["more"]]
            self.assertEqual(len(keys), len(set(keys)), "nichts doppelt in einem Weg")
            self.assertTrue(all("_entry" not in b for b in lane["books"] + lane["more"]))


class Since3212(unittest.TestCase):
    def test_description_from_same_work(self):
        import json
        import sqlite3
        import content
        db = sqlite3.connect(":memory:")
        db.row_factory = sqlite3.Row
        db.execute("CREATE TABLE book_briefs (key TEXT PRIMARY KEY, work TEXT NOT NULL, data TEXT NOT NULL, tries INTEGER, checked INTEGER)")
        text = "A long description of a novel about friendship and grief in New York. " * 2
        db.execute("INSERT INTO book_briefs VALUES ('alittlelife|yanagihara', 'alittlelife|yanagihara', ?, 1, 0)", [json.dumps({"known": True, "summary": text})])
        db.execute("INSERT INTO book_briefs VALUES ('einwenigleben|yanagihara', 'alittlelife|yanagihara', ?, 1, 0)", [json.dumps({"known": True, "summary": ""})])
        old = content.d1
        content.d1 = lambda sql, p=(): [dict(z) for z in db.execute(sql, list(p)).fetchall()]
        try:
            self.assertEqual(content.brief_texts(["einwenigleben|yanagihara"]), {"einwenigleben|yanagihara": text})
        finally:
            content.d1 = old

    def test_report_counts_missing_descriptions(self):
        from compute import content_report
        row = content_report({"mit": 3, "pending": 0, "without": 40, "error": ""})[0]
        self.assertNotIn("kommen beim nächsten Lauf", row)
        self.assertIn("40 haben noch keine Beschreibung", row)


class Since3211(unittest.TestCase):
    """Series names are not books, next volume only when fresh, read date without 'added on'"""

    def test_series_name_is_not_a_book(self):
        from lanes import _name, series_names
        e = {"books": [{"title": "Der hohe Lord (Die Gilde der Schwarzen Magier, #3)", "series_name": ""}], "candidates": []}
        self.assertIn(_name("Die Gilde der Schwarzen Magier"), series_names(e))
        self.assertEqual(_name("Die Gilde der Schwarzen Magier"), _name("Gilde der Schwarzen Magier"))

    def test_next_volume_only_fresh_or_new(self):
        from lanes import series_fresh
        today = "2026-12-03"
        self.assertTrue(series_fresh({"year": 2015}, {"read_at": "2026-08-01"}, today))     # previous volume 4 months ago
        self.assertFalse(series_fresh({"year": 2015}, {"read_at": "2023-07-13"}, today))    # dropped 3 years ago
        self.assertTrue(series_fresh({"year": 2026}, {"read_at": "2023-07-13"}, today))     # but the new volume is new
        self.assertFalse(series_fresh({"year": 2015}, {"read_at": ""}, today))              # without a date = read earlier

    def test_date_without_added(self):
        from features import read_date
        self.assertEqual(read_date({"date_read": "", "date_added": "2023-07-13"}), "")
        self.assertEqual(read_date({"date_read": "2026-01-02", "date_added": "2023-07-13"}), "2026-01-02")


class Tests(unittest.TestCase):
    def test_author_mean_only_knows_the_past(self):
        books = [{"author": "A", "stars": 5}, {"author": "A", "stars": 1}, {"author": "B", "stars": 3}]
        values, _, total = author_mean(books)
        self.assertEqual(values[0], (total, 0))   # at the first book nothing is known about A yet
        self.assertEqual(values[1][1], 1)
        self.assertGreater(values[1][0], total)   # after a 5-star book a little above the average

    def test_features_without_empty_columns(self):
        X, y, books, K, _ = table(inp())
        self.assertNotIn("online_bewertung", X.columns)   # no Hardcover data: column dropped
        self.assertEqual(list(X.columns), list(K.columns))
        self.assertEqual(len(X), len(y))

    def test_model_beats_the_mean_when_there_is_signal(self):
        e = compute_profile(inp())
        maes = {t["name"]: t["mae"] for t in e["tests"]}
        self.assertLess(maes[e["model"]], maes["Durchschnitt (zum Vergleich)"])
        # candidates with lots of humour and the fantastic first
        self.assertGreaterEqual(e["picks"][0]["fit"], e["picks"][-1]["fit"])
        self.assertIn("Python", report([e]))
        # chosen by how well it sorts (the estimate sorts suggestions): the best order of the real models
        self.assertEqual(e["chosen_by"], "order")
        real = [z for z in e["analysis"]["all_items"] if not z["name"].startswith("Durchschnitt") and "ohne" not in z["name"]]
        self.assertEqual(e["model"], max(real, key=lambda z: z["rank"])["name"])

    def test_five_tiers_separate_when_there_is_signal(self):
        a = compute_profile(inp(200))["analysis"]
        st = a["model"]["tiers"]
        self.assertEqual(len(st), 5)
        self.assertGreater(st[-1]["share"], st[0]["share"])   # in Stufe 5 gefallen mehr als in Stufe 1
        self.assertGreater(a["model"]["rank"], 0.3)
        self.assertTrue(any(o["without"] == "Buch-DNA-Achsen" and o["rank"] < a["model"]["rank"] for o in a["without"]),
                        "ohne die Achsen (da steckt das Signal) wird es schlechter")
        self.assertIn("Fünf Stufen", report([compute_profile(inp(200))]))

    def test_hit_or_miss_measured_when_there_is_signal(self):
        result = compute_profile(inp(200))
        classes = {c["key"]: c for c in result["analysis"]["classes"]}
        self.assertEqual(set(classes), {"favourite", "miss"})
        for c in classes.values():
            if c.get("models"):
                learned = next(m for m in c["models"] if m["name"].startswith("eigens"))
                self.assertGreater(learned["auc"], 0.6)
        self.assertIn("Treffer oder Reinfall", report([result]))

    def test_no_signal_no_false_tiers(self):
        a = compute_profile(inp(200, signal=False))["analysis"]
        self.assertLess(abs(a["model"]["rank"]), 0.25)

    def test_suggestions_one_author_and_series(self):
        candidates = [{"key": "a", "title": "A", "author": "X", "series_ok": True, "saved": False},
                      {"key": "b", "title": "B", "author": "x", "series_ok": True, "saved": False},
                      {"key": "c", "title": "C", "author": "Y", "series_ok": False, "saved": False},
                      {"key": "d", "title": "D", "author": "Z", "series_ok": True, "saved": False}]
        import numpy as np
        picks = suggestions(candidates, np.array([4.5, 4.4, 4.9, 3.0]))
        self.assertEqual([p["key"] for p in picks], ["a", "d"])
        self.assertEqual(percent(5), 100)
        self.assertEqual(percent(1), 0)

    def test_online_plus_deviation_learns_own_taste(self):
        import numpy as np
        import pandas as pd
        from models import OnlinePlusDeviation
        rng = np.random.default_rng(3)
        online = rng.uniform(3, 4.5, 300)
        fantasy = rng.uniform(1, 5, 300)
        y = online + 0.4 * (fantasy - 3)          # crowd + personal taste
        X = pd.DataFrame({"online_bewertung": online, "fantasy": fantasy})
        m = OnlinePlusDeviation(alpha=1).fit(X[:250], y[:250])
        self.assertLess(np.abs(m.predict(X[250:]) - y[250:]).mean(), 0.1)
        without = OnlinePlusDeviation().fit(X[["fantasy"]][:250], y[:250])   # without the online column: average as the base
        self.assertEqual(len(without.predict(X[["fantasy"]][250:])), 50)

    def test_content_neighbors_only_know_the_past(self):
        from features import NEIGHBORS, content_neighbors
        books, content = [], {}
        for i in range(40):
            match_kind = i % 2                           # two kinds of books: kind 1 is liked
            books.append({"key": f"b{i}", "stars": 5 if match_kind else 2})
            content[f"b{i}"] = [1.0, 0.0] if match_kind else [0.0, 1.0]
        values, candidate = content_neighbors(books, content)
        self.assertTrue(all(w != w for w in values[:NEIGHBORS]))   # too few earlier books before: NaN
        self.assertGreater(values[39], 0)          # kind 1: similar earlier ones were liked better than the average
        self.assertLess(values[38], 0)
        content["new"] = [0.9, 0.1]
        self.assertGreater(candidate({"key": "new"}), 0)
        self.assertTrue(candidate({"key": "unbekannt"}) != candidate({"key": "unbekannt"}))   # NaN

    def test_content_report_shows_error(self):
        from compute import content_report, people_report
        self.assertIn("12 kommen", content_report({"mit": 3, "pending": 12, "error": ""})[0])
        self.assertIn("Problem:** kaputt", content_report({"mit": 0, "pending": 12, "error": "kaputt"})[0])
        self.assertEqual(content_report(None), [])
        self.assertIn("nicht möglich", people_report({"error": "verboten", "abgerufen": 0}, None, None)[0])

    def test_people_like_you_finds_similar_readers_from_the_past(self):
        from people import similar_readers
        rng = random.Random(5)
        # 60 books, the reader likes the even ones. "Same" people rate like them, "other" people the opposite way.
        books = [{"stars": 5 if i % 2 == 0 else 2, "hc": {"id": i}} for i in range(60)]
        ratings = {}
        for i in range(60):
            items = []
            for p in range(8):
                if rng.random() < 0.6:
                    items.append((f"gleich{p}", 5.0 if i % 2 == 0 else 2.0))
                if rng.random() < 0.6:
                    items.append((f"anders{p}", 2.0 if i % 2 == 0 else 5.0))
            ratings[i] = items
        values, info = similar_readers(books, ratings)
        self.assertTrue(all(w != w for w in values[:10]))   # too little history at the start
        even = [w for i, w in enumerate(values) if i % 2 == 0 and w == w]
        odd = [w for i, w in enumerate(values) if i % 2 == 1 and w == w]
        self.assertTrue(even and odd)
        self.assertGreater(min(even), 0)                 # similar people liked their favourites better
        self.assertLess(max(odd), 0)
        self.assertGreater(info["people"], 0)
        empty, _ = similar_readers(books, None)
        self.assertTrue(all(w != w for w in empty))

    def test_people_like_you_measures_more_than_the_crowd(self):
        from people import discover, for_candidates
        books = [{"stars": 5 if i % 2 == 0 else 2, "hc": {"id": i}} for i in range(40)]
        ratings = {i: [(f"gleich{p}", 5.0 if i % 2 == 0 else 2.0) for p in range(5)]
                          + [(f"anders{p}", 2.0 if i % 2 == 0 else 5.0) for p in range(5)] for i in range(40)}
        ratings[100] = [(f"gleich{p}", 5.0) for p in range(5)] + [(f"anders{p}", 2.0) for p in range(5)]   # Geheimtipp
        ratings[101] = [(f"gleich{p}", 5.0) for p in range(5)] + [(f"anders{p}", 5.0) for p in range(5)]   # everybody loves it
        values = for_candidates(books, [{"key": "tipp", "hc": {"id": 100}}, {"key": "all_items", "hc": {"id": 101}},
                                          {"key": "lacks", "hc": None}], ratings)
        self.assertGreater(values["tipp"], 0.5)          # your people like it much more than the others
        self.assertLess(abs(values["all_items"]), 0.3)        # everybody likes it: nothing personal
        self.assertNotIn("lacks", values)
        self.assertEqual(discover(books, [], None), [])

    def test_period_features(self):
        from features import reading_year, period
        self.assertAlmostEqual(reading_year("2025-07-14"), 2025.5)
        self.assertTrue(reading_year("") != reading_year(""))
        books = [{"stars": 4, "date_read": f"2024-0{i + 1}-01"} for i in range(6)] + [{"stars": 2, "date_read": "2025-01-01"}]
        values, now = period(books, "2026-12-01")
        self.assertTrue(values[0][1] != values[0][1])        # no average yet
        self.assertEqual(values[6][1], 4.0)                 # only books before
        self.assertAlmostEqual(now[0], 2026 + 11 / 12)
        X, *_ = table(inp())
        self.assertIn("zeit_schnitt_zuletzt", X.columns)

    # gradient boosting crashed on a column that was empty at the start
    def test_all_models_handle_empty_columns(self):
        import numpy as np
        import pandas as pd
        from sklearn.base import clone
        from models import MODELS
        rng = np.random.default_rng(2)
        X = pd.DataFrame({"online_bewertung": rng.uniform(3, 4.5, 80), "a": rng.uniform(1, 5, 80),
                          "people_like_you": [np.nan] * 60 + list(rng.normal(0, 0.3, 20))})
        y = rng.uniform(1, 5, 80)
        for name, (model, _) in MODELS.items():
            prediction = clone(model).fit(X[:60], y[:60]).predict(X[60:])
            self.assertEqual(len(prediction), 20, name)

    def test_time_travel_detects_working_method(self):
        from time_travel import time_travel
        rng = random.Random(4)
        books, candidates = [], []
        for i in range(300):
            fantasy = rng.uniform(1, 5)
            axes = [3, 3, 3, 3, 3, 3, fantasy, 3]
            # the reader reads mostly fantasy, the online rating is chance
            if fantasy > 3.2 and i < 200:
                books.append({"key": f"b{i}", "title": f"B{i}", "shelf": "read", "stars": 5 if fantasy > 4 else 4,
                                "date_read": f"20{20 + i // 40}-{i % 12 + 1:02d}-{i % 27 + 1:02d}",
                                "dna": {"axes": axes}, "hc": {"id": i, "rating": rng.uniform(3, 4.5), "ratings": 100}, "pages": 300})
            else:
                candidates.append({"key": f"k{i}", "title": f"K{i}", "dna": {"axes": axes},
                                   "hc": {"id": i, "rating": rng.uniform(3, 4.5), "ratings": 100}, "pages": 300})
        z = time_travel({"books": books, "candidates": candidates}, {}, None)
        self.assertTrue(z["cutoffs"])
        names = {m["name"]: m for m in z["methods"]}
        self.assertNotIn("Inhalt ähnlich zu deinen Lieblingen", names)   # no fingerprints
        self.assertGreater(names["Buch-DNA nah an deinen Lieblingen"]["read_at"], names["Zufall (zum Vergleich)"]["read_at"] + 0.1)
        from compute import time_travel_report
        self.assertIn("| Zufall (zum Vergleich) |", "\n".join(time_travel_report(z)))
        self.assertIn("skipped", time_travel({"books": books[:10], "candidates": candidates}, {}, None))

    def test_spotify_finds_the_right_book(self):
        from spotify import fits, check, words
        self.assertEqual(words("Der Name des Windes: Die Königsmörder-Chronik. Erster Tag (Band 1)")[:2], ["name", "des"])
        self.assertTrue(fits("Der Name des Windes", "Patrick Rothfuss", "Der Name des Windes - Die Königsmörder-Chronik 1", ["Patrick Rothfuss"]))
        self.assertFalse(fits("Der Name des Windes", "Patrick Rothfuss", "Der Name der Rose", ["Umberto Eco"]))
        self.assertFalse(fits("Es", "Stephen King", "Es war einmal", ["Irgendwer"]))
        self.assertTrue(fits("Slaughterhouse-Five", "Kurt Vonnegut Jr.", "Slaughterhouse-Five", ["Kurt Vonnegut"]), "Jr. is no name")
        self.assertFalse(fits("Momo", "Michael Ende", "Momo (Hörspiel)", ["Michael Ende"]), "a radio play is not the book")
        import os
        old = os.environ.pop("SPOTIFY_CLIENT_ID", None)
        self.assertIsNone(check([{"title": "X", "author": "Y"}]))
        if old:
            os.environ["SPOTIFY_CLIENT_ID"] = old

    def test_spotify_per_language(self):
        import spotify
        from spotify import album_language, apply
        self.assertEqual(album_language("Die schönste Version (Ungekürzte Lesung)", "Die schönste Version", "Die schönste Version"), "de")
        self.assertEqual(album_language("Pride and Prejudice (Unabridged)", "Stolz und Vorurteil", "Pride and Prejudice"), "en")
        self.assertEqual(album_language("Stolz und Vorurteil", "Stolz und Vorurteil", "Pride and Prejudice"), "de")
        self.assertEqual(album_language("Momo", "Momo", "Momo"), "", "same title, no hint: unknown")
        albums = {"stolz vorurteil": [{"match_kind": "Album", "name": "Stolz und Vorurteil (Ungekürzt)", "link": "de"}],
                  "pride prejudice": [{"match_kind": "Album", "name": "Pride and Prejudice", "link": "en"}]}
        searched = []
        old = spotify.search_spotify, spotify.PAUSE
        spotify.search_spotify = lambda title, author: searched.append(title) or albums.get(" ".join(spotify.words(title)), [])
        spotify.PAUSE = 0
        try:
            found = spotify.find({"title": "Pride and Prejudice", "author": "Jane Austen", "titles": {"de": "Stolz und Vorurteil"}})
            self.assertEqual(searched, ["Stolz und Vorurteil", "Pride and Prejudice"])
            self.assertEqual((found["de"]["link"], found["en"]["link"], found["any"]["link"]), ("de", "en", "de"))
            searched.clear()
            self.assertIsNone(spotify.find({"title": "Momo", "author": "Michael Ende"})["en"])
            self.assertEqual(searched, ["Momo"], "one search when both titles are the same")
        finally:
            spotify.search_spotify, spotify.PAUSE = old
        b = {}
        apply(b, found)
        self.assertEqual((b["spotify"]["link"], b["spotify_lang"]["en"]["link"]), ("de", "en"))
        apply(b, None)
        self.assertIsNone(b["spotify"])

    def test_time_travel_new_lanes(self):
        import numpy as np
        from time_travel import favorite_authors, newly_published
        before_books = [{"author": "Ursula K. Le Guin", "stars": 5, "dna_v": np.array([1.0, 1.0])},
                  {"author": "Jemand", "stars": 2, "dna_v": np.array([5.0, 5.0])}]
        shelf = [{"author": "Ursula K. Le Guin", "year": 1969, "dna_v": np.array([1.0, 1.0])},
                 {"author": "Jemand", "year": 2025, "dna_v": np.array([1.0, 1.0])},
                 {"author": "Neu", "year": 2025, "dna_v": np.array([5.0, 5.0])}]
        p = favorite_authors(before_books, shelf, None)
        self.assertGreater(p[0], p[1])
        self.assertTrue(np.isnan(p[2]))
        n = newly_published(before_books, shelf, None, day="2026-03-01")
        self.assertTrue(np.isnan(n[0]))                    # 1969 is not new
        self.assertGreater(n[1], n[2])                     # new and similar to your favourites first

    def test_patterns_mood_detects_momentum(self):
        from patterns import mood
        books = []
        for i in range(80):   # phases: 8 heavy, then 8 light books
            heavy = 5 if (i // 8) % 2 == 0 else 1
            books.append({"shelf": "read", "stars": 4, "date_read": f"20{20 + i // 12}-{i % 12 + 1:02d}-15",
                            "dna": {"axes": [heavy, 3]}})
        s = mood({"axes": ["weight", "tempo"], "books": books})
        axis = next(a for a in s["axis_list"] if a["axis"] == "weight")
        self.assertEqual(axis["patterns"], "Schwung")   # in einer Phase bleibt es gleich
        self.assertLess(axis["error"]["schwung"], axis["error"]["mean_value"])

    def test_patterns_tempo_and_buttons(self):
        from patterns import buttons, tempo
        books = [{"shelf": "read", "stars": 5 if i % 2 else 2, "pages": 300, "format": "book",
                    "date_started": "2026-01-01", "date_read": "2026-01-03" if i % 2 else "2026-01-30", "key": f"k{i}"} for i in range(40)]
        t = tempo({"books": books})
        self.assertGreater(t["groups"][0]["rang_tempo"], 0.5)   # books read quickly have more stars
        k = buttons({"books": books, "feedback": [{"key": "k1", "match_kind": "saved"}, {"key": "x", "match_kind": "never"}]})
        self.assertEqual(k["total"], 2)
        self.assertEqual(k["saved_read"], 1)
        self.assertEqual(buttons({"books": []})["total"], 0)

    def test_friends_and_author_lanes(self):
        import numpy as np
        from time_travel import _sequel, friend_profiles, friends_list
        self.assertTrue(_sequel("Die zwei Türme (Der Herr der Ringe, #2)"))
        self.assertFalse(_sequel("Die Gefährten (Der Herr der Ringe, #1)"))
        self.assertTrue(_sequel("Harry Potter Band 3"))
        friends = [{"profile": "person-1-1a2b", "books": [{"key": "a", "title": "A", "author": "X", "stars": 5, "date_read": "2025-01-01"},
                                                     {"key": "b", "title": "B", "author": "Y", "stars": 5, "date_read": "2026-06-01"},
                                                     {"key": "c", "title": "C", "author": "Z", "stars": 2, "date_read": "2025-01-01"}]}]
        shelf = [{"key": "a"}, {"key": "b"}, {"key": "c"}]
        p = friend_profiles([], shelf, None, friends=friends, day="2025-12-31")
        self.assertEqual(p[0], 5)
        self.assertTrue(np.isnan(p[1]))   # read only after the cut-off date
        self.assertTrue(np.isnan(p[2]))   # was not liked
        items = friends_list({"books": [{"key": "a"}]}, friends)
        self.assertEqual([f["title"] for f in items], ["B"])
        self.assertEqual(items[0]["who"], ["Person-1"])

    def test_lanes_3_18(self):
        """Lanes: works in another language drop out, reasons from YOUR books, buttons count, continue a series."""
        from lanes import lanes
        e = inp(120)
        for b in e["books"]:
            b["hc"] = {"rating": 3.9, "ratings": 100}
            b["work"] = f"werk{b['id']}"
        # favourite author with a new book, and volume 2 of a series whose volume 1 was liked
        e["books"].append({"id": "r1", "key": "r1", "work": "r1", "title": "Reihe (Saga, #1)", "author": "Autorin 1", "shelf": "read", "stars": 5,
                           "date_read": "2026-11-01", "series_name": "Saga", "series_number": 1,
                           "dna": {"axes": [3] * 8, "tags": []}, "hc": {"rating": 4.0, "ratings": 50}})
        for b in e["books"]:
            if b["author"] == "Autorin 1":
                b["stars"] = 5
        e["candidates"] = [
            {"key": "r2", "work": "r2", "title": "Reihe 2 (Saga, #2)", "author": "Autorin 1", "source": "pool", "series_name": "Saga",
             "series_number": 2, "series_ok": True, "dna": {"axes": [3] * 8, "tags": []}, "hc": {"rating": 4.1, "ratings": 50}},
            {"key": "new", "work": "neuwerk", "title": "Neues von Autorin 1", "author": "Autorin 1", "source": "pool",
             "series_ok": True, "dna": {"axes": [3] * 8, "tags": []}, "hc": {"rating": 4.0, "ratings": 50}},
            {"key": "uebersetzt", "work": "werk3", "title": "Buch 3 auf Englisch", "author": "Autorin 3", "source": "pool",
             "series_ok": True, "dna": {"axes": [3] * 8, "tags": []}, "hc": {"rating": 4.0, "ratings": 50}},
            {"key": "never", "work": "never", "title": "Nicht für mich", "author": "Wer", "source": "pool",
             "series_ok": True, "dna": {"axes": [4] * 8, "tags": []}, "hc": {"rating": 4.5, "ratings": 50}},
        ] + [{"key": f"k{i}", "work": f"k{i}", "title": f"Kandidat {i}", "author": f"Neue {i}", "source": "catalog", "origin": "Vorrat: Klassiker 19. Jahrhundert",
              "klassiker": True, "series_ok": True, "year": 1850 + i, "dna": {"axes": [3, 3, 3, 3, 3, 1 + i % 5, 1 + i % 5, 3], "tags": []},
              "hc": {"rating": 3.5 + i / 20, "ratings": 50}} for i in range(12)]
        e["feedback"] = [{"key": "never", "match_kind": "never", "dna": [4] * 8}]
        friend = {"profile": "person-2-aprg", "books": [{"key": "f1", "work": "f1", "title": "Bens Liebling", "author": "M", "shelf": "read", "stars": 5,
                                                     "date_read": "2026-01-01", "dna": {"axes": [2] * 8, "tags": []}, "hc": {"rating": 4.0, "ratings": 50}},
                                                    # read twice → still named only once in the friend reason
                                                    {"key": "f1", "work": "f1", "title": "Bens Liebling", "author": "M", "shelf": "read", "stars": 4,
                                                     "date_read": "2025-01-01", "dna": {"axes": [2] * 8, "tags": []}, "hc": {"rating": 4.0, "ratings": 50}},
                                                    {"key": "x", "work": "werk5", "title": "Buch 5", "author": "Autorin 5", "shelf": "read", "stars": 5,
                                                     "date_read": "2026-01-01", "dna": {"axes": [2] * 8, "tags": []}}]}
        w = lanes(e, None, [friend], None)
        all_items = {b["key"]: (lane["id"], b) for lane in w["lanes"] for b in lane["books"]}
        self.assertNotIn("uebersetzt", all_items, "gleiches Werk, das du schon kennst")
        self.assertNotIn("x", all_items, "Freund:innen-Buch, das du schon kennst")
        self.assertNotIn("never", all_items, "Nicht für mich")
        self.assertEqual(all_items["r2"][0], "series")
        self.assertIn("Band 2", all_items["r2"][1]["reason"])
        self.assertEqual(all_items["new"][0], "authors")
        self.assertEqual(all_items["f1"][0], "friends")
        self.assertEqual(all_items["f1"][1]["reason"], "Person-2: 5 ★")
        self.assertTrue(any(lane["id"] == "klassiker" for lane in w["lanes"]))
        self.assertEqual(len(all_items), sum(len(lane["books"]) for lane in w["lanes"]), "jedes Buch nur in einem Weg")
        from lanes import report as lanes_report
        self.assertIn("Reihe weiterlesen", "\n".join(lanes_report(w)))

    def test_clean_titles_3_18_1(self):
        from lanes import clean_title
        self.assertEqual(clean_title("Der Seewolf. ( Ab 13 J.). (7089 627)."), "Der Seewolf")
        self.assertEqual(clean_title("Mittagsstunde (German Edition)"), "Mittagsstunde")
        self.assertEqual(clean_title("Catch-22"), "Catch-22")
        self.assertEqual(clean_title("1984"), "1984")

    def test_brief_texts_without_database(self):
        import os
        import unittest.mock
        from content import fetch
        # without credentials even where the workflow sets them (Deploy, Engine): a test never asks the real database
        without = {k: v for k, v in os.environ.items() if k not in ("CLOUDFLARE_ACCOUNT_ID", "CLOUDFLARE_API_TOKEN", "D1_DATABASE_ID", "GEMINI_API_KEY")}
        with unittest.mock.patch.dict(os.environ, without, clear=True):
            vectors, pending, problem = fetch([{"key": "a", "title": "A", "author": "B"}])
        self.assertEqual(vectors, {})


class YearForecast(unittest.TestCase):
    """Monte Carlo forecast until New Year's Eve and its calibration (forecast.py)"""

    @staticmethod
    def books(per_day, start="2025-01-01", end="2026-12-06"):
        from datetime import date, timedelta
        out, d = [], date.fromisoformat(start)
        while d <= date.fromisoformat(end):
            out += [{"shelf": "read", "date_read": d.isoformat()}] * per_day(d)
            d += timedelta(1)
        return out

    def test_steady_reader_has_no_range(self):
        import forecast
        f = forecast.year_forecast({"today": "2026-12-06", "books": self.books(lambda d: 1)}, goal=360)
        self.assertEqual((f["days_left"], f["p10"], f["p50"], f["p90"]), (25, 25, 25, 25))
        self.assertEqual(f["done"], 340)
        self.assertAlmostEqual(sum(f["histogram"]), 1, places=3)
        self.assertEqual(f["goal_chance"], 1.0)
        self.assertTrue(all(r["coverage"] == 1 for r in f["calibration"]))

    def test_streaky_reader(self):
        import forecast
        # ten days with two books, twenty days with none: the range must be wide, the goal uncertain
        f = forecast.year_forecast({"today": "2026-12-06", "books": self.books(lambda d: 2 if d.toordinal() % 30 < 10 else 0)}, goal=250)
        self.assertLess(f["p10"], f["p90"])
        self.assertGreater(f["goal_chance"], 0)
        self.assertLess(f["goal_chance"], 1)
        names = [r["name"] for r in f["calibration"]]
        self.assertIn(f["method"], names)
        self.assertTrue(any(n.startswith("Bisher in der App") for n in names))
        self.assertTrue(any("Kalibrierung" in line for line in forecast.report(f)))

    def test_too_little(self):
        import forecast
        self.assertIn("note", forecast.year_forecast({"today": "2026-12-06", "books": []}))
        f = forecast.year_forecast({"today": "2026-12-06", "books": self.books(lambda d: 1, start="2026-11-01")})
        self.assertEqual(f["tests"], 0)       # no test points yet: a plain default, no calibration
        self.assertEqual(f["calibration"], [])

    def test_interval_score(self):
        import forecast
        self.assertEqual(forecast.interval_score(10, 20, 15), 10)
        self.assertAlmostEqual(forecast.interval_score(10, 20, 22), 30)


if __name__ == "__main__":
    unittest.main()


class Since411(unittest.TestCase):
    """Book DNA second round: themes, time, form, language as features; every feature on its own"""

    def test_themes_become_features_and_count(self):
        from analysis import single_features
        e = inp(120)
        for i, b in enumerate(e["books"]):
            if i >= 100:
                continue   # not asked yet: NaN, not "no"
            colonial = i % 3 == 0
            b["dna"].update({"themes": ["Kolonialismus"] if colonial else ["Liebe"], "era": "1945–1990" if i % 2 else "seit 1990",
                             "pov": "ich", "lang": "en"})
            b["stars"] = 5 if colonial else min(b["stars"], 3)
        X, y, books, K, _ = table(e)
        self.assertIn("thema_kolonialismus", X.columns)
        self.assertIn("era_1945_1990", X.columns)
        self.assertNotIn("pov_ich", X.columns, "the same for every book: says nothing")
        self.assertTrue(X["thema_kolonialismus"].isna().sum() == 20)
        self.assertIn("thema_kolonialismus", K.columns)
        single = single_features(X, y)
        self.assertEqual(single["plus"][0][0], "thema_kolonialismus")
        self.assertIn("thema_liebe", [c for c, _, _ in single["minus"]])
        text = "\n".join(__import__("compute").single_report(single))
        self.assertIn("Thema: kolonialismus", text)


class EmptyFeatures(unittest.TestCase):
    def test_no_warning_for_a_feature_without_values(self):
        import warnings
        import numpy as np
        import pandas as pd
        from sklearn.impute import SimpleImputer
        from sklearn.pipeline import make_pipeline
        from sklearn.linear_model import Ridge
        X = pd.DataFrame({"a": [1.0, 2.0, 3.0, 4.0], "zeit_lesejahr": [np.nan] * 4})
        with warnings.catch_warnings():
            warnings.simplefilter("error")
            make_pipeline(SimpleImputer(strategy="median", keep_empty_features=True), Ridge()).fit(X, [1, 2, 3, 4])


class ReadingPace(unittest.TestCase):
    """Monte Carlo range for the books you are reading (reading_pace.py)"""

    @staticmethod
    def samples(n=60, group="book", seed=1):
        from datetime import date, timedelta
        import numpy as np
        rng = np.random.default_rng(seed)
        day = date(2025, 1, 1)
        out = []
        for _ in range(n):
            pace = float(np.exp(rng.normal(np.log(40), 0.5)))
            pages = float(rng.integers(150, 600))
            days = max(1, round(pages / pace))
            end = day + timedelta(days=days - 1)
            out.append({"group": group, "solo": pages / days, "eff_days": days, "pages": pages,
                        "start": day.isoformat(), "end": end.isoformat(), "real_start": True})
            day = end + timedelta(days=1)
        return out, day.isoformat()

    def test_range_and_calibration(self):
        from reading_pace import reading_pace, report as reading_report
        samples, today = self.samples()
        r = reading_pace({"today": today, "reading_samples": samples})
        g = r["groups"]["book"]
        self.assertLess(g["p10"], g["p50"])
        self.assertLess(g["p50"], g["p90"])
        self.assertEqual(len(g["grid"]), 99)   # the whole distribution for the app (narrowed per book there)
        self.assertEqual(g["grid"], sorted(g["grid"]))
        self.assertTrue(any(not row["window"] for row in g["calibration"]))   # the app's old range takes part
        self.assertGreater(g["tests"], 8)
        self.assertGreater(g["coverage"], 0.5)
        self.assertNotIn("audio", r["groups"])   # no audiobooks: nothing for them
        self.assertTrue(any("gewählt" in line for line in reading_report(r)))

    def test_too_few_books(self):
        from reading_pace import reading_pace
        samples, today = self.samples(n=5)
        g = reading_pace({"today": today, "reading_samples": samples})["groups"]["book"]
        self.assertIn("note", g)
        self.assertEqual(reading_pace({"today": today, "reading_samples": []}).get("note")[:5], "Noch ")

    def test_only_books_before_the_start_count(self):
        from reading_pace import _prepare, _tests
        samples, _ = self.samples(n=20)
        for t, before in _tests(_prepare(samples)):
            self.assertTrue(all(s["end"] < t["start"] for s in before))


class ForecastOpen(unittest.TestCase):
    """Year forecast with the books you are reading (forecast_open.py)"""

    def test_new_books_count_only_started_and_finished_inside(self):
        from forecast_open import new_counts
        # book A day 10–12, book B day 14–20; windows of 5 days
        periods = [(10, 12, "book", 3), (14, 20, "book", 7)]
        starts, counts = new_counts(periods, 0, 25, 5)
        by_start = dict(zip(starts.tolist(), counts.tolist()))
        self.assertEqual(by_start[9], 1)    # (9, 14]: A inside, B ends later
        self.assertEqual(by_start[10], 0)   # A started on day 10 = before the window (open, not new)
        self.assertEqual(by_start[15], 0)   # B started on 14
        self.assertEqual(by_start[13], 0)   # B needs 7 days

    def test_open_books_nearly_done_finish_soon(self):
        import numpy as np
        from forecast_open import finished_open
        rng = np.random.default_rng(1)
        pools = {"book": np.exp(rng.normal(np.log(40), 0.5, 4000))}
        nearly = {"group": "book", "pages": 400, "units": 9, "entered": 360, "entry_units": 8}
        fresh = {"group": "book", "pages": 800, "units": 0, "entered": 0, "entry_units": 0}
        self.assertGreater(finished_open([nearly], pools, 3, rng, 1000).mean(), 0.95)
        self.assertLess(finished_open([fresh], pools, 3, rng, 1000).mean(), 0.05)
        both = finished_open([nearly, fresh], pools, 60, rng, 1000)
        self.assertGreater(both.mean(), 1.5)   # in two months both are done
        # your entry's pace picks the part of the pool: a slow entry finishes later than a fast one
        slow = {"group": "book", "pages": 400, "units": 10, "entered": 100, "entry_units": 10}    # 10 pages/day
        quick = {"group": "book", "pages": 400, "units": 3, "entered": 270, "entry_units": 3}     # 90 pages/day
        self.assertLess(finished_open([slow], pools, 5, rng, 1000).mean(), 0.1)
        self.assertGreater(finished_open([quick], pools, 3, rng, 1000).mean(), 0.5)

    def test_year_forecast_tests_the_open_variant(self):
        import forecast
        from datetime import date
        samples, today = ReadingPace.samples(n=80, seed=3)
        books = [{"shelf": "read", "date_read": s["end"]} for s in samples]
        periods = [{"start": s["start"], "end": s["end"], "group": "book", "eff_days": s["eff_days"], "real_start": True} for s in samples]
        today = date(date.fromisoformat(today).year, 12, 6).isoformat() if today < "2026-12-06" else today
        inp = {"today": today, "books": books, "reading_samples": samples, "read_periods": periods,
               "open_books": [{"group": "book", "pages": 300, "start": today, "units": 0.0, "entered": 0, "entry_units": 0}]}
        f = forecast.year_forecast(inp, goal=0, reading=None)
        opened = [r for r in f["calibration"] if r.get("open")]
        self.assertEqual(len(opened), 3)
        self.assertTrue(all(0 <= r["coverage"] <= 1 and r["tests"] > 0 for r in opened))
        self.assertIn("with_open", f)


class EntryProgress(unittest.TestCase):
    """What your entered progress tells (entry_progress.py, since 4.12)"""

    def test_entry_pulls_the_middle_and_old_way_runs_ahead(self):
        import numpy as np
        from entry_progress import old_mid, predict, weighted_mid
        grid = np.arange(5, 104, dtype=float)   # like the JS test: 5 … 103 pages/day
        plain = weighted_mid(grid, np.inf, 0, 0, None)
        self.assertLess(weighted_mid(grid, np.inf, 20, 10, 0.8), weighted_mid(grid, np.inf, 20, 1, 0.8))
        self.assertLess(weighted_mid(grid, np.inf, 20, 1, 0.8), plain)
        self.assertGreaterEqual(old_mid(grid, np.inf, 20), 20)
        # page 60 after 4 reading days (15/day), predicted 4 days later: the old way runs far ahead
        old = predict("old", grid, 1000, 4, 60, 8)
        new = predict((0.3, 1.0), grid, 1000, 4, 60, 8)
        self.assertGreater(predict((0.3, 1.3), grid, 1000, 4, 60, 8), new)   # factor: faster after the entry
        self.assertGreater(old, 300)
        self.assertLess(new, 200)

    def test_chooses_the_width_that_fits_your_entries(self):
        import numpy as np
        from entry_progress import entry_progress
        rng = np.random.default_rng(5)
        samples = [{"group": "book", "solo": float(v), "eff_days": 10.0, "pages": 300.0, "start": 700000 + 20 * i,
                    "end": 700009 + 20 * i, "real": True} for i, v in enumerate(np.exp(rng.normal(np.log(30), 0.8, 30)))]
        from datetime import date
        start = date.fromordinal(701000).isoformat()
        # every book runs at its own steady pace: the entry tells a lot
        checkpoints = []
        for pace in np.exp(rng.normal(np.log(30), 0.8, 12)):
            pages = 600.0
            pts = [[d, min(pages * 0.9, pace * d)] for d in (2.0, 5.0)] + [[pages / pace, pages]]
            checkpoints.append({"group": "book", "pages": pages, "start": start, "points": pts})
        e = entry_progress(checkpoints, samples[::-1], {}, date.fromordinal(701100).isoformat())
        self.assertGreaterEqual(e["pairs"], 6)
        self.assertLessEqual(e["sigma"], 0.5)
        old = next(r for r in e["rows"] if r["name"].startswith("4.7"))
        best = e["rows"][0]
        self.assertLess(best["error"], old["error"])
        self.assertGreaterEqual(old["bias"], 0)   # the old way ran ahead
        self.assertEqual(e["factor"], 1.0)        # steady pace in every book: no factor
        self.assertEqual(entry_progress([], samples, {}, "2026-12-08")["sigma"], 0.8)   # too few: the default


class FamousFirst(unittest.TestCase):
    """Klassiker and Neu erschienen: well-known first, then close to your favourites (time_travel.py, since 4.8)"""

    @staticmethod
    def entry(key, ratings, dna, year=1900, klassiker=True):
        import numpy as np
        return {"key": key, "year": year, "klassiker": klassiker, "hc": {"ratings": ratings, "readers": 0}, "dna_v": np.array(dna, dtype=float)}

    def test_known_classic_beats_an_unknown_close_one(self):
        import numpy as np
        from time_travel import known_classic
        fav = [{"dna_v": np.array([3.0, 3.0]), "stars": 5}]
        shelf = [self.entry("unknown", 15, [3, 3]), self.entry("famous", 90000, [3.5, 3]), self.entry("other", 50000, [1, 5], klassiker=False)]
        p = known_classic(fav, shelf, None)
        self.assertGreater(p[1], p[0])
        self.assertTrue(np.isnan(p[2]))

    def test_popular_new_with_trending_bonus(self):
        import numpy as np
        from time_travel import popular_new
        fav = [{"dna_v": np.array([3.0, 3.0]), "stars": 5}]
        shelf = [self.entry("friend", 30, [3, 3], year=2026), self.entry("hit", 40000, [3.4, 3], year=2025),
                 self.entry("trend", 200, [3.6, 3], year=2026), self.entry("old", 90000, [3, 3], year=2010)]
        p = popular_new(fav, shelf, None, day="2026-12-07")
        self.assertGreater(p[1], p[0])
        self.assertTrue(np.isnan(p[3]))
        q = popular_new(fav, shelf, None, day="2026-12-07", trending={"trend"})
        self.assertGreater(q[2], q[0])

    def test_candidates_keep_their_stock_origin(self):
        from candidates import _entry
        e = _entry({"key": "k", "title": "T", "author": "A", "source": "catalog", "classic": True}, source="Vorrat: Klassiker der Moderne")
        self.assertEqual((e["source"], e["origin"], e["classic"], e["klassiker"]), ("catalog", "Vorrat: Klassiker der Moderne", True, True))

    def test_trending_reason_only_when_named_lately(self):
        from candidates import _entry
        from reasons import reason
        old = _entry({"key": "a", "title": "A", "author": "X", "year": 2025}, source="Vorrat: Gerade gefragt (Open Library)")
        now = _entry({"key": "b", "title": "B", "author": "Y", "year": 2025, "trending": True}, source="Vorrat: Neu und gelobt")
        self.assertFalse(old["trending"])
        self.assertNotIn("gerade viel gelesen", reason("new", old, [], {}, []))
        self.assertTrue(reason("new", now, [], {}, []).startswith("gerade viel gelesen · erschienen 2025"))


class EmptyProfile(unittest.TestCase):
    """A profile without books of its own still gets lanes: friends' favourites, new and popular, classics."""

    def test_lanes_without_own_books(self):
        from lanes import lanes
        e = inp(0)
        e["candidates"] = [{"key": f"n{i}", "work": f"n{i}", "title": f"Neu {i}", "author": f"Neue {i}", "source": "catalog", "series_ok": True,
                            "year": 2026, "dna": {"axes": [3] * 8, "tags": []}, "hc": {"rating": 4.0, "ratings": 10 * (i + 1)}} for i in range(5)] \
            + [{"key": f"c{i}", "work": f"c{i}", "title": f"Klassiker {i}", "author": f"Alt {i}", "source": "catalog", "klassiker": True,
                "series_ok": True, "year": 1850 + i, "dna": {"axes": [3] * 8, "tags": []}, "hc": {"rating": 4.0, "ratings": 100 * (i + 1)}} for i in range(5)]
        friend = {"profile": "person-2-aprg", "books": [{"key": "f1", "work": "f1", "title": "Liebling", "author": "M", "shelf": "read", "stars": 5,
                                                     "date_read": "2026-01-01", "dna": {"axes": [2] * 8, "tags": []}, "hc": {"rating": 4.0, "ratings": 50}}]}
        w = lanes(e, None, [friend], None)
        by_lane = {lane["id"]: lane["books"] for lane in w["lanes"]}
        self.assertEqual(set(by_lane), {"friends", "new", "klassiker"})
        self.assertEqual(by_lane["klassiker"][0]["key"], "c4", "the best known classic first")
        self.assertEqual(by_lane["new"][0]["key"], "n4", "the most read new book first")
        self.assertTrue(all(b["reason"] and not b["reason"].endswith(", ") for books in by_lane.values() for b in books))

    def test_classics_are_at_least_twenty_years_old(self):
        from lanes import lanes
        e = inp(0)
        e["today"] = "2026-12-17"
        book = lambda key, year, **more: {"key": key, "work": key, "title": key, "author": f"Autor {key}", "source": "catalog",
                                          "klassiker": True, "series_ok": True, "year": year, "dna": {"axes": [3] * 8, "tags": []},
                                          "hc": {"rating": 4.0, "ratings": 100}, **more}
        e["candidates"] = [book("old", 1950), book("limit", 2006), book("modern", 2018, classic=True),
                           book("unknown-listed", None, classic=True), book("unknown-tag", None)]
        w = lanes(e, None, [], None)
        keys = {b["key"] for lane in w["lanes"] if lane["id"] == "klassiker" for b in lane["books"] + lane.get("more", [])}
        self.assertEqual(keys, {"old", "limit", "unknown-listed"})

    def test_friends_are_the_followed_profiles(self):
        def profile(name, rated, **more):
            return {"profile": name, "books": [{"title": f"{name} {i}", "stars": 4} for i in range(rated)], **more}
        a, b, c = profile("anna", 25), profile("ben", 25), profile("clara", 5)
        names = lambda inp: [f["profile"] for f in friends_of(inp, [a, b, c])]
        self.assertEqual(names(a), ["ben"], "never chosen: everyone with enough ratings")
        a["following"] = ["clara"]
        self.assertEqual(names(a), [], "Ben is not followed, Clara has too few ratings")
        a["following"] = ["ben"]
        self.assertEqual(names(a), ["ben"])

    def test_start_lanes_for_new_profiles(self):
        from lanes import start_lanes
        a = inp(30)
        a["candidates"] = [{"key": "wish", "work": "wish", "title": "Wunsch", "author": "W", "source": "tbr", "series_ok": True, "year": 2026,
                            "dna": {"axes": [3] * 8, "tags": []}, "hc": {"rating": 4.0, "ratings": 999}},
                           {"key": "n1", "work": "n1", "title": "Neu", "author": "N", "source": "catalog", "series_ok": True, "year": 2026,
                            "dna": {"axes": [3] * 8, "tags": []}, "hc": {"rating": 4.0, "ratings": 50}}]
        for b in a["books"]:
            b["key"] = b["work"] = f"b{b['id']}"
        s = start_lanes([a])
        self.assertTrue(s["start"])
        keys = {b["key"] for w in s["lanes"] for b in w["books"]}
        self.assertIn("n1", keys)
        self.assertNotIn("wish", keys, "nobody's wish list")
        self.assertFalse(any(w["id"] == "friends" for w in s["lanes"]), "someone new follows nobody yet")


class WishListGroups(unittest.TestCase):
    """"Will ich lesen" in groups by reason, ordered like your lanes"""

    def entry(self, **more):
        e = {"sequel": False, "vorband": None, "friends": [], "author": "A B", "year": 1990, "klassiker": False}
        e.update(more)
        return e

    def test_first_reason_wins(self):
        from wishlist import stack_group
        authors = {"a b": [{"stars": 4.5}], "x c": [{"stars": 2}]}
        g = lambda e, stars=4.0: stack_group(e, authors, stars, 3.8, 2026)
        self.assertEqual(g(self.entry(sequel=True, vorband={"stars": 4}, friends=[{"stars": 5}])), "series")
        self.assertEqual(g(self.entry(sequel=True, vorband={"stars": 3}, friends=[{"stars": 5}])), "friends")
        self.assertEqual(g(self.entry()), "authors")
        self.assertEqual(g(self.entry(author="X C", year=2026)), "new")
        self.assertEqual(g(self.entry(author="X C", klassiker=True)), "klassiker")
        self.assertEqual(g(self.entry(author="X C")), "similar")
        self.assertEqual(g(self.entry(author="X C"), stars=3.0), "rest")

    def test_groups_follow_lane_order_rest_last(self):
        from wishlist import stack_groups
        items = [{"key": "a", "group": "rest"}, {"key": "b", "group": "klassiker"}, {"key": "c", "group": "friends"},
                 {"key": "d", "group": "klassiker"}]
        groups = stack_groups(items, ["klassiker", "similar", "friends"])
        self.assertEqual([g["id"] for g in groups], ["klassiker", "friends", "rest"])
        self.assertEqual(groups[0]["keys"], ["b", "d"])


class SeriesContinueTest(unittest.TestCase):
    """"Reihe weiterlesen": average of all rated volumes, a very bad last volume, only real series."""

    def _vol(self, series, n, stars, read_at="2026-11-01"):
        return {"series_name": series, "series_number": n, "stars": stars, "read_at": read_at}

    def _next(self, series, n, key):
        return {"key": key, "title": key, "author": "A", "source": "series", "sequel": True, "series_fresh": True,
                "series_name": series, "series_number": n}

    def test_rule(self):
        import lanes
        lanes.series_continue.today = "2026-12-13"
        before = [self._vol("Weak middle", 1, 5), self._vol("Weak middle", 2, 3), self._vol("Weak middle", 3, 4.5),
                  self._vol("Bad last", 1, 5), self._vol("Bad last", 2, 2),
                  self._vol("Low", 1, 3.25), self._vol("Low", 2, 3.25),
                  self._vol("The Midnight Library", 1, 5)]
        shelf_ = [self._next("Weak middle", 4, "a"), self._next("Bad last", 3, "b"), self._next("Low", 3, "c"),
                  self._next("The Midnight Library", 2, "d")]
        lanes.SERIES_CONFIRMED = {"weak middle", "bad last", "low"}
        try:
            points = lanes.series_continue(before, shelf_)
        finally:
            lanes.SERIES_CONFIRMED = None
        self.assertFalse(points[0] != points[0], "one weak volume in between does not end the series")
        self.assertTrue(all(p != p for p in points[1:]))
        why = lanes.series_continue.why
        self.assertEqual(why["b"], "Band davor nur 2 ★")
        self.assertEqual(why["c"], "Bände davor im Schnitt nur 3,25 ★")
        self.assertIn("keine bestätigte Reihe", why["d"])

    def test_one_edition_per_volume(self):
        import lanes
        lanes.series_continue.today = "2026-12-13"
        before = [dict(self._vol("Bullerbü", 1, 4), title="Die Kinder aus Bullerbü"),
                  dict(self._vol("Bullerbü", 2, 4), title="Wir Kinder aus Bullerbü")]
        swedish = dict(self._next("Bullerbü", 3, "sv"), title="Mera om oss barn i Bullerbyn")
        german = dict(self._next("Bullerbü", 3, "de"), title="Mehr von uns Kindern aus Bullerbü")
        points = lanes.series_continue(before, [swedish, german])
        self.assertGreater(points[1], points[0], "the edition in the language of the volume you read wins")
        self.assertEqual(lanes._volume(swedish), lanes._volume(german))
        self.assertIsNone(lanes._volume({"series_name": "", "series_number": 2}))
