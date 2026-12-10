"""Tests for the report-only test on reading choice (choice_test.py)."""

import json
import unittest

import numpy as np

import ai
import choice_test as ct


class FakeD1:
    """Remembers INSERTs into choice_test, answers SELECTs from them."""

    def __init__(self):
        self.rows = {}

    def __call__(self, sql, params=()):
        if sql.startswith("CREATE"):
            return []
        if sql.startswith("INSERT"):
            for i in range(0, len(params), 3):
                self.rows[params[i]] = params[i + 1]
            return []
        if "choice_test" in sql:
            return [{"key": k, "data": self.rows[k]} for k in params if k in self.rows]
        return []


def book(i, axes, themes=(), stars=4, hc_id=None):
    return {"key": f"k{i}", "title": f"Buch Nummer {i}", "author": "A", "stars": stars, "date_read": f"2025-01-{i + 1:02d}",
            "dna": {"axes": list(axes), "themes": list(themes)}, "hc": {"id": hc_id or 100 + i}}


class FineThemes(unittest.TestCase):
    def test_read_themes_drops_unknown_and_duplicates(self):
        text = json.dumps([{"n": 1, "t": "Buch Nummer 0", "k": 1, "th": ["toxische Partnerschaft", "Toxische Partnerschaft", "Kindheit auf dem Land"]},
                           {"n": 2, "t": "Buch Nummer 1", "k": 0}, {"n": 3, "t": "Falscher Titel", "k": 1, "th": ["x"]}])
        out = ct.read_themes(text, ["Buch Nummer 0", "Buch Nummer 1", "Buch Nummer 2"])
        self.assertEqual(out, {1: ["toxische Partnerschaft", "Kindheit auf dem Land"], 2: []})

    def test_asks_only_new_books_and_only_allowed_ai(self):
        d1, calls = FakeD1(), []

        def ask(prompt, schema, providers=ai.PROVIDERS, **_):
            calls.append(providers)
            titles = [line.split('"')[1] for line in prompt.splitlines() if line[:1].isdigit() and '"' in line]
            return json.dumps([{"n": i, "t": t, "k": 1, "th": [f"Thema {i}", "zweites"]} for i, t in enumerate(titles, 1)]), "gemini", "m"

        embed = lambda texts: ("e", [[1.0, 0.0]] * len(texts))
        books = [book(i, [3] * 8) for i in range(4)]
        stored, costs = ct.fine_themes(books, d1, 1, ask=ask, embed=embed, sleep=None)
        self.assertEqual(set(stored), {"k0", "k1", "k2", "k3"})
        self.assertEqual(costs["asked"], 4)
        self.assertEqual(calls, [ct.AI_FOR["fine_themes"]])
        # second night: everything is in D1, no AI
        _, costs = ct.fine_themes(books, d1, 2, ask=ask, embed=embed, sleep=None)
        self.assertEqual((costs["asked"], len(calls)), (0, 1))


class Phase(unittest.TestCase):
    def test_next_book_close_in_themes_wins_over_axes(self):
        # two theme phases (A, then B), axes random: fine themes find the next book, axes do not
        rng = np.random.default_rng(1)
        seq = []
        for i in range(30):
            v = np.array([[1.0, 0.0]]) if i < 15 else np.array([[0.0, 1.0]])
            seq.append({"axes": rng.uniform(1, 5, 8), "themes": ["X"], "fine": v})
        result = {m["name"]: m for m in ct.phase_test(seq)["methods"]}
        self.assertGreater(result["feine Themen"]["place"], 0.6)
        self.assertLess(abs(result["Achsen (wie die Lane heute)"]["place"] - 0.5), 0.15)

    def test_too_few_books(self):
        self.assertEqual(ct.phase_test([{"axes": np.ones(8), "themes": [], "fine": np.ones((1, 2))}] * 5)["steps"], 0)


class Spread(unittest.TestCase):
    def test_distribution_formats(self):
        self.assertEqual(ct.distribution([{"rating": 5, "count": 3}, {"rating": 1, "count": 1}]), {5.0: 3.0, 1.0: 1.0})
        self.assertEqual(ct.distribution({"4.5": 2, "2": 1}), {4.5: 2.0, 2.0: 1.0})
        self.assertEqual(ct.distribution('[{"stars": 3, "ratings": 4}]'), {3.0: 4.0})
        self.assertIsNone(ct.distribution("kaputt"))
        self.assertIsNone(ct.distribution([1, 2]))

    def test_spread_of(self):
        s = ct.spread_of({1.0: 50, 5.0: 50})
        self.assertAlmostEqual(s["mean"], 3.0)
        self.assertAlmostEqual(s["sd"], 2.0)
        self.assertAlmostEqual(s["low"], 0.5)

    def test_spread_test_finds_link(self):
        books, spreads = [], {}
        for i in range(60):
            sd = 0.5 + i / 60
            books.append({"stars": 3 + (i >= 30) * 1.5, "hc": {"id": i}})
            spreads[i] = {"mean": 3.8, "sd": sd}
        t = ct.spread_test(books, spreads)
        self.assertGreater(t["rho_stars"], 0.5)
        self.assertEqual([d["name"] for d in t["thirds"]], ["wenig Streuung", "mittel", "viel Streuung"])
        self.assertEqual(ct.spread_test(books[:5], spreads), {"books": 5})

    def test_fetch_spread_reports_unknown_format(self):
        ask = lambda q, v: {"books": [{"id": 1, "ratings_distribution": [{"rating": 5, "count": 30}]},
                                      {"id": 2, "ratings_distribution": "???"}]}
        out, raw = ct.fetch_spread([1, 2], ask=ask)
        self.assertEqual(list(out), [1])
        self.assertEqual(raw, "???")


class Contrast(unittest.TestCase):
    def test_contrast_uses_groq_and_skips_books_without_both_sides(self):
        d1, used = FakeD1(), []
        books = [book(1, [3] * 8, hc_id=1), book(2, [3] * 8, hc_id=2)]
        spreads = {1: {"sd": 1.5}, 2: {"sd": 1.2}}
        reviews = {1: {"fans": [{"review_raw": "Wunderbar"}], "critics": [{"review_raw": "Zäh"}]}, 2: {"fans": [], "critics": []}}

        def ask(prompt, schema, providers=ai.PROVIDERS, groq_hint=None):
            used.append(providers)
            return json.dumps({"buecher": [{"n": 1, "t": "Buch Nummer 1", "fans": "Sprache", "kritik": "Tempo"}]}), "groq", "m"

        out, costs = ct.contrasts(books, spreads, d1, 1, ask=ask, ask_hc=lambda q, v: reviews[v["id"]])
        self.assertEqual([(e["title"], e["fans"], e["kritik"]) for e in out], [("Buch Nummer 1", "Sprache", "Tempo")])
        self.assertEqual(used, [ct.AI_FOR["review_contrast"]])
        self.assertIn("contrast:2", d1.rows)   # remembered as "none", not asked again


class AskAll(unittest.TestCase):
    def test_providers_limit_who_answers(self):
        import os
        old = dict(os.environ)
        os.environ.update({"GEMINI_API_KEY": "g", "GROQ_API_KEY": "q"})
        try:
            ai.forget()
            seen = []

            def post(url, payload, head, time_value=60):
                seen.append(url)
                return {"choices": [{"message": {"content": "{}"}}]}

            _text, provider, _m = ai.ask_all("frage", {}, post=post, providers=("groq",))
            self.assertEqual(provider, "groq")
            self.assertTrue(all("groq" in u for u in seen))
        finally:
            os.environ.clear()
            os.environ.update(old)
            ai.forget()


class Report(unittest.TestCase):
    def test_report_text(self):
        t = {"profile": "p", "costs": {"asked": 2, "calls": 1, "embedded": 4},
             "examples": [{"title": "T", "themes": ["Liebe"], "fine": ["leichte Liebesgeschichte"]}],
             "phase": {"books": 30, "steps": 27, "methods": [{"name": "feine Themen", "place": 0.7, "hits": 0.3}]},
             "spread": {"books": 3}, "raw_format": "???",
             "contrast": [{"title": "T", "author": "A", "sd": 1.4, "stars": 4, "fans": "f", "kritik": "k"}]}
        text = "\n".join(ct.report(t))
        self.assertIn("leichte Liebesgeschichte", text)
        self.assertIn("| feine Themen | 70 % | 30 % |", text)
        self.assertIn("Format unbekannt", text)
        self.assertIn("stört: k", text)

    def test_only_with_switch(self):
        self.assertTrue(ct.enabled({"ENGINE_CHOICE_TEST": "1"}))
        self.assertFalse(ct.enabled({}))


if __name__ == "__main__":
    unittest.main()
