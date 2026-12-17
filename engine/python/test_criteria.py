"""Tests for the reading-criteria test (criteria.py)."""
import json
import random
import unittest

import criteria as cr
from test_choice_test import FakeD1


def book(i, stars, online=None):
    hc = {"rating": online, "ratings": 100} if online else {}
    return {"key": f"k{i}", "title": f"Buch Nummer {i}", "author": "A", "stars": stars, "shelf": "read",
            "date_read": f"20{20 + i // 300}-{i // 28 % 12 + 1:02d}-{i % 28 + 1:02d}", "hc": hc}


def answer(batch, values):
    return json.dumps([{"n": j, "t": b["title"], "k": 1, **values(b)} for j, b in enumerate(batch, 1)])


class ReadAnswerTest(unittest.TestCase):
    def test_unknown_wrong_title_and_missing_value(self):
        full = {k: 3 for k in cr.KEYS}
        text = json.dumps([{"n": 1, "t": "Buch Nummer 0", "k": 1, **full}, {"n": 2, "t": "Buch Nummer 1", "k": 0},
                           {"n": 3, "t": "Anderer Titel", "k": 1, **full},
                           {"n": 4, "t": "Buch Nummer 3", "k": 2, **{**full, "sog": 9}}])
        out = cr.read_answer(text, ["Buch Nummer 0", "Buch Nummer 1", "Buch Nummer 2", "Buch Nummer 3"])
        self.assertEqual(out, {1: full, 2: {}, 4: {}})

    def test_question_names_every_criterion(self):
        q = cr.question([{"title": "T", "author": "A", "description": "Inhalt"}])
        self.assertTrue(all(f'"{k}"' in q for k in cr.KEYS))
        self.assertIn("[Inhalt: Inhalt]", q)


class FetchTest(unittest.TestCase):
    def test_asks_only_new_books_newest_first_and_keeps_answers(self):
        d1 = FakeD1()
        books = [book(i, 4) for i in range(25)]
        asked = []

        def ask(prompt, schema, providers):
            self.assertEqual(providers, ("gemini",))
            batch = sorted([b for b in books if f'"{b["title"]}"' in prompt], key=lambda b: prompt.index(f'"{b["title"]}"'))
            asked.append([b["key"] for b in batch])
            return answer(batch, lambda b: {k: 4 for k in cr.KEYS}), "gemini", "m"

        found, costs = cr.fetch(books, d1, 1, ask=ask, sleep=None, at_most=15)
        self.assertEqual((costs["asked"], costs["calls"]), (15, 2))
        self.assertIn("k24", asked[0], "newest first")
        self.assertNotIn("k0", asked[0] + asked[1])
        found, costs = cr.fetch(books, d1, 2, ask=ask, sleep=None)
        self.assertEqual(costs["asked"], 10, "the 15 from the first night are not asked again")
        self.assertEqual(len(found), 25)


class StarTestTest(unittest.TestCase):
    def test_criteria_that_decide_the_stars_win(self):
        rng = random.Random(3)
        books, found = [], {}
        for i in range(200):
            values = {k: rng.randint(1, 5) for k in cr.KEYS}
            stars = min(5, max(1, round(1 + 0.8 * values["figuren"] + 0.2 * rng.random())))
            books.append(book(i, stars, online=round(rng.uniform(3.5, 4.3), 2)))
            found[f"k{i}"] = values
        t = cr.star_test(books, found)
        by = {m["name"]: m for m in t["models"]}
        self.assertLess(by["Online + Kriterien"]["error"], by["Online-Bewertung (heute)"]["error"] - 0.2)
        self.assertEqual(max(t["weights"], key=t["weights"].get), "figuren")
        lines = cr.report({"profile": "person-1", "costs": {"asked": 0, "calls": 0}, "books": 200, "done": 200,
                           "unknown": 0, "test": t, "examples": []})
        self.assertTrue(any("helfen deutlich" in z for z in lines))

    def test_too_few_books(self):
        t = cr.star_test([book(i, 4) for i in range(10)], {f"k{i}": {k: 3 for k in cr.KEYS} for i in range(10)})
        self.assertEqual(t, {"books": 10})
        lines = cr.report({"profile": "p", "costs": {"asked": 10, "calls": 1}, "books": 10, "done": 10, "unknown": 0,
                           "test": t, "examples": []})
        self.assertTrue(any("wartet" in z for z in lines))


class FlagTest(unittest.TestCase):
    def test_read_flags_only_sure_answers(self):
        text = json.dumps([{"n": 1, "t": "Buch Nummer 0", "k": 1, "gewalt": 1, "objekt": 0, "rassismus": 0},
                           {"n": 2, "t": "Buch Nummer 1", "k": 0},
                           {"n": 3, "t": "Buch Nummer 2", "k": 1, "gewalt": 2, "objekt": 0, "rassismus": 0}])
        out = cr.read_flags(text, ["Buch Nummer 0", "Buch Nummer 1", "Buch Nummer 2"])
        self.assertEqual(out, {1: {"gewalt": 1, "objekt": 0, "rassismus": 0}, 2: {}, 3: {}})
        q = cr.flag_question([{"title": "T", "author": "A"}])
        self.assertTrue(all(f'"{k}"' in q for k in cr.FLAG_KEYS))

    def test_flags_kept_apart_from_criteria(self):
        d1 = FakeD1()
        books = [book(i, 4) for i in range(12)]

        def ask(prompt, schema, providers):
            batch = sorted([b for b in books if f'"{b["title"]}"' in prompt], key=lambda b: prompt.index(f'"{b["title"]}"'))
            values = {k: 0 for k in cr.FLAG_KEYS} if "Ja/Nein" in prompt else {k: 3 for k in cr.KEYS}
            return answer(batch, lambda b: values), "gemini", "m"

        flags, costs = cr.fetch(books, d1, 1, ask=ask, sleep=None, flags=True)
        self.assertEqual((costs["asked"], len(flags)), (12, 12))
        found, costs = cr.fetch(books, d1, 1, ask=ask, sleep=None)
        self.assertEqual(costs["asked"], 12, "the flags are no criteria")
        self.assertEqual(set(found["k0"]), set(cr.KEYS))

    def test_penalty_for_a_dealbreaker_wins_and_is_checked_against_reviews(self):
        rng = random.Random(5)
        books, flags = [], {}
        for i in range(200):
            online = round(rng.uniform(3.5, 4.3), 2)
            bad = i % 9 == 0
            stars = max(1.0, min(5.0, round(online + rng.uniform(-0.3, 0.3) - (2.0 if bad else 0), 1)))
            b = book(i, stars, online=online)
            b.update({"review_length": 100, "tone": -1 if bad else 0, "review_notes": {"p": [], "k": ["figuren"] if bad else []}})
            books.append(b)
            flags[b["key"]] = {"gewalt": int(bad), "objekt": 0, "rassismus": 0}
        t = cr.flag_test(books, flags)
        by = {m["name"]: m for m in t["models"]}
        self.assertLess(by["Online + Abzug bei roten Tüchern"]["error"], by["Online-Bewertung (heute)"]["error"] - 0.1)
        self.assertLess(t["penalty"], -1.5)
        self.assertEqual(t["reviews"]["flagged"]["critical"], t["flagged"])
        self.assertEqual(t["reviews"]["others"]["critical"], 0)
        lines = cr.flag_report({"costs": {"asked": 200, "calls": 20}, "done": 200, "unknown": 0, "test": t,
                                "flagged": [{"title": "Kafka am Strand", "stars": 2.2, "flags": ["gewalt", "objekt"],
                                             "critique": [], "tone": -1, "haltung": 3}]})
        text = "\n".join(lines)
        self.assertIn("der Abzug hilft (", text)
        self.assertIn("| Kafka am Strand | 2,2 | sexuelle Gewalt unreflektiert, Frauen als Objekte | 3 | (Ton kritisch) |", text)

    def test_no_penalty_without_enough_flagged_books_before(self):
        books = [book(i, 4, online=4.0) for i in range(80)]
        flags = {b["key"]: {"gewalt": int(i == 79), "objekt": 0, "rassismus": 0} for i, b in enumerate(books)}
        t = cr.flag_test(books, flags)
        by = {m["name"]: m["error"] for m in t["models"]}
        self.assertEqual(by["Online + Abzug bei roten Tüchern"], by["Online-Bewertung (heute)"])
        self.assertTrue(any("wartet" in z for z in cr.flag_report({"costs": {"asked": 0, "calls": 0}, "done": 5,
                                                                    "unknown": 0, "test": {"books": 5}})))


if __name__ == "__main__":
    unittest.main()
