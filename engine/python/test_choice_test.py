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


    def test_themes_are_kept_when_embeddings_fail_and_embedded_next_night(self):
        d1 = FakeD1()

        def ask(prompt, schema, providers=ai.PROVIDERS, **_):
            titles = [line.split('"')[1] for line in prompt.splitlines() if line[:1].isdigit() and '"' in line]
            return json.dumps([{"n": i, "t": t, "k": 1, "th": ["eins", "zwei"]} for i, t in enumerate(titles, 1)]), "gemini", "m"

        def full(texts):
            raise RuntimeError('HTTP Error 429: Too Many Requests: { "error": { "code": 429 } }')

        slept = []
        books = [book(i, [3] * 8) for i in range(3)]
        stored, costs = ct.fine_themes(books, d1, 1, ask=ask, embed=full, sleep=slept.append)
        self.assertEqual(slept.count(ct.LIMIT_WAIT), 1)   # waited once
        self.assertIn("kommen im nächsten Lauf", costs["error"])
        self.assertNotIn("{", costs["error"])
        self.assertEqual(stored["k0"]["themes"], ["eins", "zwei"])   # kept, without vectors
        calls = []
        embed = lambda texts: calls.append(texts) or ("e", [[1.0, 0.0]] * len(texts))
        stored, costs = ct.fine_themes(books, d1, 2, ask=ask, embed=embed, sleep=None)
        self.assertEqual((costs["asked"], costs["embedded"]), (0, 6))
        self.assertEqual(len(stored["k2"]["vectors"]), 2)

    def test_newest_books_are_asked_first(self):
        asked = []

        def ask(prompt, schema, providers=ai.PROVIDERS, **_):
            asked.append([line.split('"')[1] for line in prompt.splitlines() if line[:1].isdigit() and '"' in line])
            raise RuntimeError("stop")

        ct.fine_themes([book(i, [3] * 8) for i in range(20)], FakeD1(), 1, ask=ask, embed=None, sleep=None)
        self.assertEqual(asked[0][0], "Buch Nummer 19")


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

    def test_estimate_with_spread_only_helps_when_spread_says_something(self):
        rng = np.random.default_rng(3)
        mean, sd = rng.uniform(3, 4.5, 120), rng.uniform(0.6, 1.2, 120)
        stars = np.clip(mean + rng.normal(0, 0.3, 120), 1, 5)
        e = ct.estimate_test(stars, mean, sd)
        self.assertLess(abs(e["with"] - e["without"]), 0.05)
        e = ct.estimate_test(np.clip(mean - 2 * (sd - 0.9), 1, 5), mean, sd)
        self.assertLess(e["with"], e["without"] - 0.1)
        self.assertIsNone(ct.estimate_test(stars[:10], mean[:10], sd[:10]))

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
        spreads = {1: {"sd": 1.5, "mean": 3.5}, 2: {"sd": 1.2, "mean": 3.9}}
        reviews = {1: {"fans": [{"review_raw": "Wunderbar"}], "critics": [{"review_raw": "Zäh"}]}, 2: {"fans": [], "critics": []}}

        def ask(prompt, schema, providers=ai.PROVIDERS, groq_hint=None):
            used.append(providers)
            return json.dumps({"buecher": [{"n": 1, "t": "Buch Nummer 1", "fans": "Sprache", "kritik": "Tempo",
                                            "p": ["sprache", "quatsch"], "k": ["tempo"]}]}), "groq", "m"

        out, costs = ct.contrasts(books, spreads, d1, 1, ask=ask, ask_hc=lambda q, v: reviews[v["id"]], sleep=None)
        self.assertEqual([(e["title"], e["fans"], e["kritik"], e["p"], e["k"]) for e in out.values()],
                         [("Buch Nummer 1", "Sprache", "Tempo", ["sprache"], ["tempo"])])
        self.assertEqual(used, [ct.AI_FOR["review_contrast"]])
        self.assertIn("contrast:2", d1.rows)   # remembered as "none", not asked again


class Aspects(unittest.TestCase):
    def test_critics_hitting_what_you_criticise_go_with_fewer_stars(self):
        found, notes = {}, []
        for i in range(40):
            slow = i % 2 == 0
            found[i] = {"stars": 3.0 if slow else 4.5, "mean": 3.8, "k": ["tempo"] if slow else ["humor"], "p": ["sprache"],
                        "notes": {"p": [], "k": ["tempo"] if i < 15 else []}}
            notes.append(found[i]["notes"])
        a = ct.aspect_test(found, notes)
        self.assertEqual(a["top_critique"][0], "Tempo")
        self.assertLess(a["rho_critics"], -0.5)
        self.assertLess(a["hit"]["rest"], a["miss"]["rest"])
        self.assertEqual(ct.aspect_test({}, notes), {"books": 0})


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


class StarsFromSimilarBooks(unittest.TestCase):
    def test_close_fine_themes_predict_stars(self):
        import numpy as np
        from choice_test import star_test
        rng = np.random.default_rng(1)
        seq = []
        for i in range(60):
            liked = i % 2 == 0   # two kinds of books: one theme you love, one you do not
            theme = np.array([1.0, 0.0]) if liked else np.array([0.0, 1.0])
            seq.append({"stars": 5 if liked else 2, "axes": rng.normal(size=4), "fine": np.array([theme])})
        result = star_test(seq)
        by = {m["name"]: m for m in result["methods"]}
        self.assertLess(by["feine Themen"]["error"], by["Schnitt bisher (zum Vergleich)"]["error"])
        self.assertGreater(by["feine Themen"]["rho"], 0.9)

    def test_too_few_books(self):
        from choice_test import star_test
        self.assertEqual(star_test([])["methods"], [])

    def test_fine_theme_budget_is_shared(self):
        from choice_test import fine_themes
        budget = {"left": 2}
        asked = []

        def ask(q, schema, providers=None):
            asked.append(q)
            return '{"buecher": []}', "gemini", "m"
        books = [{"key": f"k{i}", "title": f"T{i}", "author": "A"} for i in range(5)]
        d1 = lambda sql, params=None: {"results": []} if sql else None
        import lookup
        old_read, old_write = lookup.read, lookup.write
        lookup.read, lookup.write = (lambda *a, **k: {}), (lambda *a, **k: None)
        try:
            _, costs = fine_themes(books, d1, 0, ask=ask, embed=lambda texts: [], sleep=None, budget=budget)
        finally:
            lookup.read, lookup.write = old_read, old_write
        self.assertEqual(costs["asked"], 2)
        self.assertEqual(budget["left"], 0)
