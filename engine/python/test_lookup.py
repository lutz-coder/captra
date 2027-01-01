"""Tests for the lookups in Python. Without network: Hardcover, AI and D1 are faked."""

import io
import json
import sqlite3
import sys
import os
import unittest
import unittest.mock
import urllib.error
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
import ai  # noqa: E402
import lookup  # noqa: E402
from sources import Hardcover, same_book, pending, hits, work_key  # noqa: E402

AXES = [{"id": f"x{i}", "left": "links", "right": "rechts"} for i in range(8)]
TAGS = ["klassiker", "fantasy", "liebe"]


def fake_d1():
    db = sqlite3.connect(":memory:")
    unittest.addModuleCleanup(db.close)
    db.row_factory = sqlite3.Row
    for sql in [
        "CREATE TABLE book_facts (key TEXT PRIMARY KEY, series TEXT NOT NULL, n REAL NOT NULL, original TEXT NOT NULL, year INTEGER NOT NULL, born INTEGER NOT NULL, checked INTEGER NOT NULL)",
        "CREATE TABLE book_dna (key TEXT PRIMARY KEY, dna TEXT NOT NULL, checked INTEGER NOT NULL)",
        "CREATE TABLE book_places (key TEXT PRIMARY KEY, author_country TEXT NOT NULL, setting TEXT NOT NULL, checked INTEGER NOT NULL)",
        "CREATE TABLE hardcover_books (key TEXT PRIMARY KEY, data TEXT NOT NULL, checked INTEGER NOT NULL)",
    ]:
        db.execute(sql)

    def d1(sql, params=()):
        return [dict(z) for z in db.execute(sql, list(params)).fetchall()]
    d1.db = db
    return d1


def search_answer(*docs):
    return {"search": {"results": json.dumps({"hits": [{"document": d} for d in docs]})}}



class Since3213(unittest.TestCase):
    def test_title_is_series_name(self):
        r = hits(search_answer({"title": "Die Gilde der Schwarzen Magier 3: Der hohe Lord", "author_names": ["Trudi Canavan"]}),
                    "Die Gilde der Schwarzen Magier", "Trudi Canavan")
        self.assertEqual(r, {"series_only": True})
        self.assertIsNone(hits(search_answer({"title": "Etwas ganz anderes", "author_names": ["Trudi Canavan"]}),
                                  "Die Gilde der Schwarzen Magier", "Trudi Canavan"))

    def test_old_hit_with_foreign_address_is_searched_again(self):
        from sources import _matches_address
        b = {"title": "Die Gilde der Schwarzen Magier", "original": "The Magicians' Guild"}
        self.assertFalse(_matches_address("the-high-lord", b))
        self.assertTrue(_matches_address("the-magicians-guild", b))
        self.assertTrue(_matches_address("", b))

    def test_series_from_hardcover_with_known_volumes(self):
        d1 = fake_d1()
        now = 1_764_633_600_000
        for key, series, n in [("eine woche voller samstage|maar", "", 0), ("am samstag kam das sams zurueck|maar", "Sams", 2),
                              ("solo|fremd", "", 0)]:
            d1("INSERT INTO book_facts VALUES (?, ?, ?, '', 0, 0, ?)", [key, series, n, now])
        d1("INSERT INTO hardcover_books VALUES (?, ?, ?)", ["eine woche voller samstage|maar", json.dumps({"id": 11}), now])
        d1("INSERT INTO hardcover_books VALUES (?, ?, ?)", ["solo|fremd", json.dumps({"id": 12}), now])

        class HC:
            def details(self, ids):
                return {11: {"series": "Das Sams", "volume": 1}, 12: {"series": "Verlagsreihe", "volume": 7}}
        r = lookup.fetch_series(d1, HC(), now, lambda: 0, 1)
        self.assertEqual((r["asked"], r["new"], r["pending"]), (2, 1, 0))
        self.assertEqual(r["zugeordnet"], ["eine woche voller samstage (Das Sams 1)"])
        self.assertEqual(r["single"], ["solo (Verlagsreihe 7)"])
        rows = {z["key"]: (z["series"], z["n"]) for z in d1("SELECT key, series, n FROM book_facts")}
        self.assertEqual(rows["eine woche voller samstage|maar"], ("Sams", 1))
        self.assertEqual(rows["solo|fremd"], ("", 0), "nur ein Buch in der Reihe: keine Übernahme")
        self.assertEqual(lookup.fetch_series(d1, HC(), now, lambda: 0, 1)["asked"], 0, "schon gefragt")

    def test_single_book_series_once_a_volume_list_confirms_it(self):
        d1 = fake_d1()
        d1("CREATE TABLE series_volumes (key TEXT PRIMARY KEY, total INTEGER NOT NULL, finished INTEGER NOT NULL, titles TEXT NOT NULL, checked INTEGER NOT NULL)")
        d1("CREATE TABLE series_hardcover (key TEXT PRIMARY KEY, data TEXT NOT NULL, checked INTEGER NOT NULL)")
        now = 1_764_633_600_000
        for key in ["charlie and the chocolate factory|dahl", "solo|fremd"]:
            d1("INSERT INTO book_facts VALUES (?, '', 0, '', 0, 0, ?)", [key, now])
        d1("INSERT INTO hardcover_books VALUES (?, ?, ?)", ["charlie and the chocolate factory|dahl", json.dumps({"id": 31}), now])
        d1("INSERT INTO hardcover_books VALUES (?, ?, ?)", ["solo|fremd", json.dumps({"id": 32}), now])

        class HC:
            def details(self, ids):
                return {31: {"series": "Charlie Bucket", "volume": 1}, 32: {"series": "Verlagsreihe", "volume": 7}}
        r = lookup.fetch_series(d1, HC(), now, lambda: 0, 1)
        self.assertEqual(r["new"], 0, "first night: the volume list is not asked yet")
        # the engine asked for the series: Hardcover knows two volumes
        d1("INSERT INTO series_hardcover VALUES (?, ?, ?)", ["charliebucket|dahl", json.dumps({"total": 2, "titles": [["a", ""], ["b", ""]]}), now])
        d1("INSERT INTO series_volumes VALUES (?, 0, 0, '[]', ?)", ["verlagsreihe|fremd", now])
        r = lookup.fetch_series(d1, HC(), now, lambda: 0, 1)
        rows = {z["key"]: (z["series"], z["n"]) for z in d1("SELECT key, series, n FROM book_facts")}
        self.assertEqual(rows["charlie and the chocolate factory|dahl"], ("Charlie Bucket", 1))
        self.assertEqual(rows["solo|fremd"], ("", 0), "no real series according to the lists")
        self.assertEqual(r["single"], ["solo (Verlagsreihe 7)"])

    def test_single_book_series_taken_when_hardcover_counts_two_main_volumes(self):
        d1 = fake_d1()
        now = 1_764_633_600_000
        for i, key in enumerate(["ancillary justice|leckie", "catch-22|heller", "the red sister|lawrence"]):
            d1("INSERT INTO book_facts VALUES (?, '', 0, '', 0, 0, ?)", [key, now])
            d1("INSERT INTO hardcover_books VALUES (?, ?, ?)", [key, json.dumps({"id": 41 + i}), now])
        answers = {41: {"series": "Imperial Radch", "volume": 1, "volumes": 3}, 42: {"series": "Catch-22", "volume": 1, "volumes": 1},
                   43: {"series": "Book of the Ancestor", "volume": 1}}

        class HC:
            asked = []

            def details(self, ids):
                self.asked.append(list(ids))
                return {i: answers[i] for i in ids}
        hc = HC()
        r = lookup.fetch_series(d1, hc, now, lambda: 0, 1)
        rows = {z["key"]: (z["series"], z["n"]) for z in d1("SELECT key, series, n FROM book_facts")}
        self.assertEqual(rows["ancillary justice|leckie"], ("Imperial Radch", 1))
        self.assertEqual(rows["catch-22|heller"], ("", 0), "one main volume: a single novel")
        self.assertEqual(rows["the red sister|lawrence"], ("", 0), "no count yet")
        self.assertEqual(hc.asked[-1], [43], "asked again only for the series without a count")
        # a later night: Hardcover now sends the count for the book asked before
        answers[43] = {"series": "Book of the Ancestor", "volume": 1, "volumes": 3}
        lookup.fetch_series(d1, hc, now, lambda: 0, 1)
        rows = {z["key"]: (z["series"], z["n"]) for z in d1("SELECT key, series, n FROM book_facts")}
        self.assertEqual(rows["the red sister|lawrence"], ("Book of the Ancestor", 1))
        self.assertIn("catch-22 (Catch-22 1)", r["single"])

    def test_series_named_like_the_only_book_needs_the_ai_volume_list(self):
        d1 = fake_d1()
        now = 1_764_633_600_000
        d1("CREATE TABLE IF NOT EXISTS series_volumes (key TEXT PRIMARY KEY, total INTEGER, data TEXT)")
        d1("INSERT INTO series_volumes (key, total, data) VALUES ('erebos|poznanski', 2, '')")
        keys = ["2666|bolano", "erebos|poznanski", "david copperfield|dickens"]
        for i, key in enumerate(keys):
            # David Copperfield was taken by 4.24 already: dropped again
            d1("INSERT INTO book_facts VALUES (?, ?, ?, '', 0, 0, ?)", [key, "David Copperfield" if i == 2 else "", 1 if i == 2 else 0, now])
            d1("INSERT INTO hardcover_books VALUES (?, ?, ?)", [key, json.dumps({"id": 51 + i}), now])
        answers = {51: {"series": "2666", "volume": 1, "volumes": 5}, 52: {"series": "Erebos", "volume": 1, "volumes": 2},
                   53: {"series": "David Copperfield", "volume": 1, "volumes": 20}}

        class HC:
            def details(self, ids):
                return {i: answers[i] for i in ids}
        r = lookup.fetch_series(d1, HC(), now, lambda: 0, 1)
        rows = {z["key"]: (z["series"], z["n"]) for z in d1("SELECT key, series, n FROM book_facts")}
        self.assertEqual(rows["2666|bolano"], ("", 0), "five parts of one novel")
        self.assertEqual(rows["erebos|poznanski"], ("Erebos", 1), "the AI knows Erebos 2")
        self.assertEqual(rows["david copperfield|dickens"], ("", 0))
        self.assertIn("david copperfield (David Copperfield: Teile eines Buchs)", r["verworfen"])

    def test_hardcover_volume_beats_the_ai_for_the_same_series(self):
        d1 = fake_d1()
        now = 1_764_633_600_000
        for key, series, n in [("tom sawyer|twain", "The Adventures of Tom and Huck", 3), ("faust|goethe", "Faust", 1)]:
            d1("INSERT INTO book_facts VALUES (?, ?, ?, '', 0, 0, ?)", [key, series, n, now])
        d1("INSERT INTO hardcover_books VALUES (?, ?, ?)", ["tom sawyer|twain", json.dumps({"id": 21}), now])
        d1("INSERT INTO hardcover_books VALUES (?, ?, ?)", ["faust|goethe", json.dumps({"id": 22}), now])

        class HC:
            def details(self, ids):
                return {21: {"series": "Adventures of Tom and Huck", "volume": 1}, 22: {"series": "Reclams Universal-Bibliothek", "volume": 2}}
        r = lookup.fetch_series(d1, HC(), now, lambda: 0, 1)
        rows = {z["key"]: (z["series"], z["n"]) for z in d1("SELECT key, series, n FROM book_facts")}
        self.assertEqual(rows["tom sawyer|twain"], ("The Adventures of Tom and Huck", 1))
        self.assertEqual(rows["faust|goethe"], ("Faust", 1), "another series (publisher's): AI stays")
        self.assertEqual(r["korrigiert"], ["tom sawyer (The Adventures of Tom and Huck 3 → 1)"])

    def test_ai_series_dropped_when_hardcover_knows_every_book_without_one(self):
        d1 = fake_d1()
        now = 1_764_633_600_000
        for key, series, n in [("the midnight library|haig", "Midnight", 1), ("the midnight train|haig", "Midnight", 2),
                              ("eragon|paolini", "Eragon", 1), ("eldest|paolini", "Eragon", 2)]:
            d1("INSERT INTO book_facts VALUES (?, ?, ?, '', 0, 0, ?)", [key, series, n, now])
        for i, key in enumerate(["the midnight library|haig", "the midnight train|haig", "eragon|paolini"]):
            d1("INSERT INTO hardcover_books VALUES (?, ?, ?)", [key, json.dumps({"id": 31 + i}), now])

        class HC:
            def details(self, ids):   # Eragon: Hardcover sends nothing (unknown) → the AI's series stays
                return {31: {"series": "", "volume": 0}, 32: {"description": "x"}}
        r = lookup.fetch_series(d1, HC(), now, lambda: 0, 1)
        rows = {z["key"]: (z["series"], z["n"]) for z in d1("SELECT key, series, n FROM book_facts")}
        self.assertEqual(rows["the midnight train|haig"], ("", 0))
        self.assertEqual(rows["the midnight library|haig"], ("", 0))
        self.assertEqual(rows["eragon|paolini"], ("Eragon", 1))
        self.assertEqual(len(r["verworfen"]), 2)


class Since3211(unittest.TestCase):
    def test_hardcover_hit_with_other_volume_is_other_book(self):
        from sources import same_book
        self.assertFalse(same_book("Die Gilde der Schwarzen Magier 3: Der hohe Lord", ["Trudi Canavan"], "Die Gilde der Schwarzen Magier", "Trudi Canavan"))
        self.assertTrue(same_book("Eragon (Eragon, #1)", ["Christopher Paolini"], "Eragon", "Christopher Paolini"))
        self.assertTrue(same_book("Fahrenheit 451", ["Ray Bradbury"], "Fahrenheit 451", "Ray Bradbury"))

class Since3212(unittest.TestCase):
    AXES_OK = [2, 3, 4, 2, 3, 2, 5, 3]

    def test_title_answered_in_other_language_counts(self):
        text = json.dumps([
            {"n": 1, "t": "The Most Beautiful Version", "k": 1, "o": "Die schönste Version", "en": "The Most Beautiful Version", "de": "Die schönste Version",
             "a": self.AXES_OK, "s": []},
            {"n": 2, "t": "Momo", "k": 1, "o": "Momo", "en": "Momo", "de": "Momo", "a": self.AXES_OK, "s": []}])
        r = ai.read(text, ["Die schönste Version", "Ein wenig Leben"], 2026, 8, TAGS, 8)
        self.assertIn(1, r, "Titel auf Englisch zurückgenannt, Originaltitel passt")
        self.assertNotIn(2, r, "verrutschte Antwort (anderes Buch) fällt weiter raus")

    def test_dropped_asked_singly_and_reported(self):
        d1 = fake_d1()
        books = [{"key": f"b{i}|x", "title": f"Buch {i}", "author": "A X", "dnaKey": f"b{i}|x"} for i in range(3)]
        items = {"now": 1_764_633_600_000, "axes": AXES, "tags": TAGS, "book_brief": books, "hardcover": []}
        batches = []

        def ask_ai(prompt, schema):
            import re
            title = sorted(set(re.findall(r"Buch \d", prompt)))
            batches.append(title)
            # the AI never answers "Buch 1" correctly in the big packet, alone it does; "Buch 2" never
            answer = [{"n": i + 1, "t": t if t == "Buch 0" or (t == "Buch 1" and len(title) == 1) else "Quatsch", "k": 0}
                       for i, t in enumerate(title)]
            return json.dumps(answer), "gemini", "gemini-test"
        b = lookup.run(items, d1=d1, ask_ai=ask_ai, sleep=lambda *_: None, hardcover_an=False)
        self.assertEqual(batches, [["Buch 0", "Buch 1", "Buch 2"], ["Buch 1"], ["Buch 2"]])
        self.assertEqual(b["book_brief"]["unbekannt"], 2)
        self.assertEqual(b["book_brief"]["verworfen"], ["Buch 2 (KI: „Quatsch“, kennt es nicht)"], "ab 3.21.5 mit der Antwort der KI")
        self.assertEqual(b["book_brief"]["pending"], 1)
        self.assertIn("Ohne passende Antwort: Buch 2", lookup.report_text(b))
        self.assertEqual(b["book_brief"]["probleme"], [], "lesbare, aber unpassende Antwort ist kein Fehler")

    def test_blurb_goes_along(self):
        d1 = fake_d1()
        for sql in lookup.TABLES:
            d1(sql)
        books = [{"key": "daslicht|boyle", "title": "Das Licht", "author": "T. C. Boyle", "year": 0, "dnaKey": "das licht|boyle", "tries": 2, "blurb": "Ein Roman über Timothy Leary."}]
        prompts = []

        def ask_ai(prompt, schema):
            prompts.append(prompt)
            return json.dumps([{"n": 1, "t": "Das Licht", "k": 0}]), "gemini", "gemini-test"
        lookup.run({"now": 1_764_633_600_000, "axes": AXES, "tags": TAGS, "book_brief": books, "hardcover": []}, d1=d1, ask_ai=ask_ai,
                   sleep=lambda *_: None, hardcover_an=False)
        self.assertIn("Inhalt: Ein Roman über Timothy Leary.", prompts[0])
        row = d1("SELECT data, tries FROM book_briefs")[0]
        self.assertEqual(json.loads(row["data"]), {"known": False, "sources": {"description": True}})   # not asked again because of it

    def test_old_known_brief_stays_on_unknown(self):
        d1 = fake_d1()
        for sql in lookup.TABLES:
            d1(sql)
        old = {"known": True, "original": "Momo", "en": "Momo", "de": "Momo", "year": 1973, "born": 1929, "series": None,
               "dna": {"known": False, "axes": [], "tags": []}, "authorCountry": "DE", "setting": [], "summary": ""}
        d1("INSERT INTO book_briefs VALUES ('momo|ende', 'momo|ende', ?, 1, 0)", [json.dumps(old)])
        lookup.save(d1, [{"key": "momo|ende", "title": "Momo", "author": "Michael Ende", "dnaKey": "momo|ende", "tries": 1}],
                               [{"known": False}], 5)
        z = d1("SELECT data, tries FROM book_briefs WHERE key = 'momo|ende'")[0]
        self.assertTrue(json.loads(z["data"])["known"])
        self.assertEqual(z["tries"], 2)

    def test_descriptions_for_old_briefs(self):
        d1 = fake_d1()
        for sql in lookup.TABLES:
            d1(sql)
        brief = {"known": True, "original": "", "en": "", "de": "", "dna": {"known": True, "axes": self.AXES_OK, "tags": []}, "summary": ""}
        for key in ("lang|x", "kurz|x", "ohnehc|x"):
            d1("INSERT INTO book_briefs VALUES (?, ?, ?, 1, 0)", [key, key, json.dumps(brief)])
        d1("INSERT INTO hardcover_books VALUES ('lang|x', ?, 0)", [json.dumps({"id": 7})])
        d1("INSERT INTO hardcover_books VALUES ('kurz|x', ?, 0)", [json.dumps({"id": 8})])
        text = "Eine lange Beschreibung mit vielen Wörtern über das Buch und seine Figuren. " * 3

        class HC:
            asked = []

            def details(self, ids):
                HC.asked.append(list(ids))
                return {7: {"description": text}, 8: {"description": "kurz"}}
        r = lookup.fetch_descriptions(d1, HC(), 5, lambda: 0, 1)
        self.assertEqual(r, {"asked": 2, "new": 1, "without": 1})
        reading = lambda k: json.loads(d1("SELECT data FROM book_briefs WHERE key = ?", [k])[0]["data"])
        self.assertEqual(reading("lang|x")["summary"], text)
        self.assertEqual(reading("kurz|x")["no_description"], 5)
        r = lookup.fetch_descriptions(d1, HC(), 6, lambda: 0, 1)
        self.assertEqual(r["asked"], 0, "nicht jede Nacht neu fragen")


class Sources(unittest.TestCase):
    def test_work_key_like_the_app(self):
        # same values as candidateKey in public/js/stats/recommend.js
        self.assertEqual(work_key("Eragon (Eragon, #1)", "Christopher Paolini"), "eragon|paolini")
        self.assertEqual(work_key("Die Unwahrscheinlichkeit von Liebe", "Anna Zoe"), "dieunwahrscheinlichkeitvonliebe|zoe")
        self.assertEqual(work_key("Ein wenig Leben", "Hanya Yanagihara"), "einwenigleben|yanagihara")

    def test_hit_matching_with_most_ratings(self):
        payload = search_answer(
            {"title": "The Three Musketeers", "author_names": ["Alexandre Dumas"], "ratings_count": 3, "rating": 4, "id": 1},
            {"title": "The Three Musketeers", "author_names": ["Alexandre Dumas"], "ratings_count": 664, "rating": 3.9, "id": 2,
             "moods": ["adventurous"], "isbns": ["9783000000001", "9780000000002"]},
            {"title": "The Three Musketeers Study Guide", "author_names": ["Dumas"], "ratings_count": 9999, "id": 3})
        t = hits(payload, "The Three Musketeers", "Alexandre Dumas")
        self.assertEqual(t["id"], 2)
        self.assertEqual(t["isbn"], "9783000000001")
        self.assertEqual(t["moods"], ["adventurous"])
        self.assertFalse(same_book("Faust Lektürehilfe", ["Goethe"], "Faust", "Johann Wolfgang von Goethe"))

    def test_pending_like_the_app(self):
        now = 100 * 86400000
        saved = {"a": {"data": json.dumps({"rating": 4, "moods": []}), "checked": now - 1000},
                   "b": {"data": json.dumps({"none": True, "withOriginal": False}), "checked": now - 1000},
                   "c": {"data": json.dumps({"rating": 4}), "checked": now - 1000}}
        books = [{"key": "a", "title": "A", "author": "X", "original": ""},
                   {"key": "b", "title": "B", "author": "X", "original": "Bee"},      # the original came later
                   {"key": "c", "title": "C", "author": "X", "original": ""},        # Stimmungen fehlen
                   {"key": "d", "title": "D", "author": "X", "original": ""}]
        self.assertEqual([b["key"] for b in pending(books, saved, now)], ["b", "c", "d"])

    def test_hardcover_waits_on_429(self):
        calls, sleep_ = [], []

        def run_query(q, v):
            calls.append(1)
            if len(calls) == 1:
                raise RuntimeError("HTTP Error 429: Too Many Requests")
            return search_answer({"title": "Momo", "author_names": ["Michael Ende"], "ratings_count": 10, "id": 7})
        hc = Hardcover(run_query=run_query, sleep=sleep_.append, log=lambda *_: None)
        self.assertEqual(hc.book({"title": "Momo", "author": "Michael Ende", "original": ""})["id"], 7)
        self.assertIn(60, sleep_)

    def test_details_without_birth_year_when_hardcover_lacks_it(self):
        ask_all = []

        def run_query(q, v):
            ask_all.append(q)
            if "born_year" in q:
                raise RuntimeError('field "born_year" not found in type: "authors"')
            return {"books": [{"id": 5, "release_year": 1997, "description": "<p>Ein Junge &amp; ein Zauberer.</p>",
                               "book_series": [{"position": None, "series": {"name": "Sammlung"}}, {"position": 1, "series": {"name": "Harry Potter"}}],
                               "contributions": [{"author": {"name": "J.K. Rowling"}}]}]}
        d = Hardcover(run_query=run_query, sleep=lambda *_: None).details([5])[5]
        self.assertEqual(d["series"], "Harry Potter")
        self.assertEqual(d["volume"], 1)
        self.assertEqual(d["description"], "Ein Junge & ein Zauberer.")
        self.assertEqual(len(ask_all), 2)


    def test_details_with_series_size_and_without_when_hardcover_lacks_it(self):
        asked = []

        def run_query(q, v):
            asked.append(q)
            if "primary_books_count" in q and len(asked) > 1:
                raise RuntimeError('field "primary_books_count" not found in type: "series"')
            return {"books": [{"id": 5, "book_series": [{"position": 1, "series": {"name": "Imperial Radch", "primary_books_count": 3}}],
                               "contributions": []}]}
        hc = Hardcover(run_query=run_query, sleep=lambda *_: None)
        self.assertEqual(hc.details([5])[5]["volumes"], 3)
        d = hc.details([5])[5]   # now Hardcover does not know the field: asked again without it
        self.assertNotIn("primary_books_count", asked[-1])
        self.assertEqual((d["series"], d["volumes"]), ("Imperial Radch", 3))


class KI(unittest.TestCase):
    def answer(self, n, t, **more):
        return {"n": n, "t": t, "k": 1, "o": f"{t} (orig)", "en": t, "de": t, "r": "", "b": 0, "j": 2001, "g": 1960,
                "a": [3, 2, 4, 4, 2, 1, 1, 4], "s": ["fantasy", "gibt-es-nicht"], "h": "us", "l": ["US", "XX1"], **more}

    def test_read_and_drop_shifted_answers(self):
        text = json.dumps([self.answer(1, "Erstes Buch"), self.answer(2, "Ganz anderes"), {"n": 3, "t": "Drittes", "k": 0}])
        r = ai.read(text, ["Erstes Buch", "Zweites Buch", "Drittes"], 2026, 8, TAGS, 8)
        self.assertEqual(r[1]["dna"]["tags"], ["fantasy"])
        self.assertEqual(r[1]["setting"], ["US"])
        self.assertEqual(r[1]["authorCountry"], "US")
        self.assertNotIn(2, r)
        self.assertEqual(r[3], {"known": False})

    def test_truncated_and_wrapped(self):
        full = json.dumps({"books": [self.answer(1, "Buch A"), self.answer(2, "Buch B")]})
        self.assertEqual(set(ai.read(full, ["Buch A", "Buch B"], 2026, 8, TAGS, 8)), {1, 2})
        truncated = full[:len(full) - 30]
        self.assertEqual(set(ai.read(truncated, ["Buch A", "Buch B"], 2026, 8, TAGS, 8)), {1})
        self.assertEqual(ai.sample(""), "leere Antwort")

    def test_gemini_404_does_not_count_then_groq(self):
        ai.forget()
        asked = []
        ai._models.__globals__["_list"].update({"text": ["gemini-3-flash", "gemini-2.5-flash", "gemini-2.5-flash-lite", "gemini-2.0-flash"],
                                                  "embedding": []})

        def post(url, payload, head, time_value=60):
            model = url.split("/models/")[-1].split(":")[0] if "googleapis" in url else payload["model"]
            asked.append(model)
            if model == "gemini-3-flash":
                raise urllib.error.HTTPError(url, 404, "lane", {}, io.BytesIO())
            if "gemini" in model:
                raise urllib.error.HTTPError(url, 429, "Limit", {}, io.BytesIO())
            return {"choices": [{"message": {"content": "{\"buecher\": []}"}, "finish_reason": "stop"}]}
        import os
        old = dict(os.environ)
        os.environ.update({"GEMINI_API_KEY": "g", "GROQ_API_KEY": "q"})
        try:
            text, provider, model = ai.ask_all("ask", {}, post)
        finally:
            os.environ.clear()
            os.environ.update(old)
        self.assertEqual(provider, "groq")
        self.assertEqual(model, "llama-3.3-70b-versatile")
        self.assertEqual(asked[:4], ["gemini-3-flash", "gemini-2.5-flash", "gemini-2.5-flash-lite", "gemini-2.0-flash"],
                         "404 zählt nicht, danach drei echte Versuche")
        ai.forget()


class Run(unittest.TestCase):
    def test_full_run(self):
        d1 = fake_d1()
        now = 1_764_633_600_000   # 2.12.2025
        items = {"now": now, "axes": AXES, "tags": TAGS, "maxTags": 8,
                 "book_brief": [{"key": "momo|ende", "title": "Momo", "author": "Michael Ende", "year": 1973, "dnaKey": "momo|ende", "tries": 0},
                                {"key": "harry|rowling", "title": "Harry Potter und der Stein der Weisen", "author": "J.K. Rowling", "year": 1998,
                                 "dnaKey": "harry potter und der stein der weisen|rowling", "tries": 0},
                                {"key": "unbekannt|x", "title": "Unbekannt", "author": "X Y", "year": 0, "dnaKey": "unbekannt|y", "tries": 0}],
                 "hardcover": [{"key": "momo|ende", "title": "Momo", "author": "Michael Ende", "original": ""},
                               {"key": "harry|rowling", "title": "Harry Potter und der Stein der Weisen", "author": "J.K. Rowling",
                                "original": "Harry Potter and the Philosopher's Stone"}],
                 "catalog": None, "catalogTotal": 3}
        description = "A boy discovers he is a wizard and goes to a school of magic. " * 4

        def run_query(q, v):
            if "search" in q:
                if "Momo" in v["q"]:
                    return search_answer({"title": "Momo", "author_names": ["Michael Ende"], "ratings_count": 900, "rating": 4.3, "id": 1, "moods": []})
                return search_answer({"title": "Harry Potter and the Philosopher's Stone", "author_names": ["J.K. Rowling"],
                                      "ratings_count": 50000, "rating": 4.5, "id": 2, "release_year": 1997, "moods": ["magical"]})
            return {"books": [{"id": 2, "release_year": 1997, "description": description,
                               "book_series": [{"position": 1, "series": {"name": "Harry Potter"}}],
                               "contributions": [{"author": {"name": "J.K. Rowling", "born_year": 1965}}]},
                              {"id": 1, "release_year": 1973, "description": "kurz", "book_series": [], "contributions": []}]}

        def ask_ai(prompt, schema):
            self.assertIn("[Hardcover: Reihe „Harry Potter“ Band 1, erschienen 1997, Inhalt: A boy discovers he is a wizard", prompt)
            self.assertNotIn("50 bis 80 Wörter", prompt)
            axis_list = [2, 3, 4, 2, 3, 2, 5, 3]
            return json.dumps([
                {"n": 1, "t": "Momo", "k": 1, "o": "Momo", "en": "Momo", "de": "Momo", "r": "", "b": 0, "j": 1973, "g": 1929, "a": axis_list, "s": ["fantasy"], "h": "DE", "l": []},
                {"n": 2, "t": "Harry Potter und der Stein der Weisen", "k": 1, "o": "Harry Potter and the Philosopher's Stone", "en": "", "de": "",
                 "r": "Harry Potter", "b": 2, "j": 1999, "g": 0, "a": axis_list, "s": [], "h": "GB", "l": ["GB"]},
                {"n": 3, "t": "Unbekannt", "k": 0}]), "gemini", "gemini-test"

        hc = Hardcover(run_query=run_query, sleep=lambda *_: None, log=lambda *_: None)
        b = lookup.run(items, d1=d1, hc=hc, ask_ai=ask_ai, sleep=lambda *_: None, log=lambda *_: None, hardcover_an=True)
        self.assertEqual(b["hardcover"]["found"], 2)
        self.assertEqual(b["book_brief"]["stored"], 2)
        self.assertEqual(b["book_brief"]["unbekannt"], 1)
        harry = json.loads(d1("SELECT data FROM book_briefs WHERE key = 'harry|rowling'")[0]["data"])
        self.assertEqual(harry["series"], {"name": "Harry Potter", "n": 1}, "Bandnummer von Hardcover")
        self.assertEqual(harry["year"], 1997, "das früheste Jahr")
        self.assertEqual(harry["born"], 1965, "Geburtsjahr von Hardcover")
        self.assertTrue(harry["summary"].startswith("A boy"))
        momo = json.loads(d1("SELECT data FROM book_briefs WHERE key = 'momo|ende'")[0]["data"])
        self.assertEqual(momo["summary"], "", "zu kurze Beschreibung zählt nicht")
        work = d1("SELECT work FROM book_briefs WHERE key = 'harry|rowling'")[0]["work"]
        self.assertEqual(work, "harrypotterandthephilosophersstone|rowling")
        self.assertEqual(len(d1("SELECT * FROM book_dna")), 2)
        self.assertEqual(d1("SELECT series, n FROM book_facts WHERE key = 'harry|rowling'")[0], {"series": "Harry Potter", "n": 1})
        self.assertEqual(json.loads(d1("SELECT data FROM hardcover_books WHERE key = 'harry|rowling'")[0]["data"])["orig"], True)
        text = lookup.report_text(b)
        self.assertIn("| Steckbriefe | 3 | 2 |", text)
        self.assertIn("Gemini 1", text)

    def test_not_understood_goes_into_report_with_sample(self):
        d1 = fake_d1()
        items = {"now": 1_764_633_600_000, "axes": AXES, "tags": TAGS, "book_brief": [{"key": "a|b", "title": "A Buch", "author": "B", "dnaKey": "a|b"}],
                 "hardcover": []}
        b = lookup.run(items, d1=d1, ask_ai=lambda p, s: ("Das weiß ich nicht.", "groq", "llama"), sleep=lambda *_: None,
                                hardcover_an=False)
        self.assertIn("Antwort nicht verstanden (llama: „Das weiß ich nicht.“)", b["book_brief"]["probleme"][0])


    def test_truncated_batch_is_halved(self):
        """cut-off answer → ask the same packet again, halved"""
        d1 = fake_d1()
        books = [{"key": f"b{i}|x", "title": f"Buch {i}", "author": "A X", "dnaKey": f"b{i}|x"} for i in range(4)]
        items = {"now": 1_764_633_600_000, "axes": AXES, "tags": TAGS, "book_brief": books, "hardcover": []}
        sizes = []

        def ask_ai(prompt, schema):
            import re
            title = sorted(set(re.findall(r"Buch \d", prompt)))
            sizes.append(len(title))
            if len(title) > 2:
                return '[{"n":1,"t":"Buch 0","k":1,"a":[3,3', "gemini", "gemini-test, abgeschnitten"
            return json.dumps([{"n": i + 1, "t": t, "k": 0} for i, t in enumerate(title)]), "gemini", "gemini-test"
        b = lookup.run(items, d1=d1, ask_ai=ask_ai, sleep=lambda *_: None, hardcover_an=False)
        self.assertEqual(sizes, [4, 2, 2])
        self.assertEqual(b["book_brief"]["halbiert"], 1)
        self.assertEqual(b["book_brief"]["asked"], 4)
        self.assertIn("1× Paket halbiert", lookup.report_text(b))


class AiErrors320(unittest.TestCase):
    """Python sends its own User-Agent (Groq blocked "Python-urllib" with 403), Gemini 503 is
    passed on, and the report names all models."""

    def setUp(self):
        import ai
        ai.forget()
        os.environ["GROQ_API_KEY"] = "x"

    def test_user_agent(self):
        import connection
        self.assertNotIn("Python-urllib", connection.USER_AGENT)

    def test_groq_all_models_failing(self):
        import io
        import urllib.error
        import ai

        def post(url, payload, head, time_value=60):
            raise urllib.error.HTTPError(url, 403, "Forbidden: error code: 1010", {}, io.BytesIO(b""))
        with self.assertRaises(RuntimeError) as f:
            ai._groq("ask", post)
        text = str(f.exception)
        for m in ai.GROQ_MODELS:
            self.assertIn(m, text)
        self.assertIn("1010", text)
        self.assertEqual(ai._blocked, set())   # 1010 is not the model's fault: do not block it


class Since411(unittest.TestCase):
    """Book DNA, second round (themes.py)"""

    def setUp(self):
        import themes
        self.themes = themes
        self.d1 = fake_d1()
        self.d1("CREATE TABLE book_briefs (key TEXT PRIMARY KEY, work TEXT NOT NULL, data TEXT NOT NULL, tries INTEGER NOT NULL, checked INTEGER NOT NULL)")
        self.now = 1_765_000_000_000
        dna = {"known": True, "axes": [3] * 8, "tags": ["klassiker"]}
        self.d1("INSERT INTO book_dna VALUES (?, ?, ?)", ["a bend in the river|naipaul", json.dumps(dna), self.now])
        self.d1("INSERT INTO book_dna VALUES (?, ?, ?)", ["fertig|schon", json.dumps({**dna, "v": 2, "themes": ["Liebe"]}), self.now])
        self.items = {"axes": AXES, "tags": TAGS, "maxTags": 8, "dna_more": [
            {"key": "a bend in the river|naipaul", "dnaKey": "a bend in the river|naipaul", "title": "A Bend in the River", "author": "V. S. Naipaul"},
            {"key": "fertig|schon", "dnaKey": "fertig|schon", "title": "Fertig", "author": "Schon"},
            {"key": "kleines buch|unbekannt", "dnaKey": "kleines buch|unbekannt", "title": "Kleines Buch", "author": "Unbekannt"},
            {"key": "geheim|niemand", "dnaKey": "geheim|niemand", "title": "Geheim", "author": "Niemand"},
        ]}
        self.d1("INSERT INTO book_briefs VALUES (?, ?, ?, 1, ?)", ["kleines buch|unbekannt", "w", json.dumps({"known": False, "summary": "Ein Mädchen wächst in einem Dorf auf und verliert ihre Mutter."}), self.now])

    def answer(self, prompt, schema):
        self.prompts.append(prompt)
        rows = []
        if "A Bend in the River" in prompt:
            rows.append({"n": 1, "t": "A Bend in the River", "k": 1, "th": ["Kolonialismus", "Exil und Migration", "Erfunden"], "z": "1945–1990", "p": "ich", "ol": "EN", "a": [4] * 8, "s": ["fantasy"]})
        if "Kleines Buch" in prompt:
            n = 2 if "A Bend" in prompt else 1
            rows.append({"n": n, "t": "Kleines Buch", "k": 2, "th": ["Kindheit", "Trauer und Verlust"], "z": "seit 1990", "p": "er/sie", "ol": "de", "a": [2] * 8, "s": ["liebe"]})
        if "Geheim" in prompt:
            rows.append({"n": len(rows) + 1, "t": "Geheim", "k": 0})
        return json.dumps(rows), "gemini", "test"

    def test_themes_time_form_language_merged_axes_kept(self):
        self.prompts = []
        searched = []
        r = self.themes.run(self.d1, self.items, lambda keys: lookup.descriptions_for(self.d1, None, self.items["dna_more"], False)(keys),
                            self.now, lambda: 0, 1, ask_ai=self.answer, search=lambda p: searched.append(p) or "")
        self.assertEqual(r["pending"], 3, "the finished one (v 2) is not asked again")
        self.assertIn("[Inhalt: Ein Mädchen wächst", self.prompts[0], "the description goes along")
        rows = {z["key"]: json.loads(z["dna"]) for z in self.d1("SELECT key, dna FROM book_dna")}
        naipaul = rows["a bend in the river|naipaul"]
        self.assertEqual(naipaul["themes"], ["Kolonialismus", "Exil und Migration"], "unknown themes dropped")
        self.assertEqual((naipaul["era"], naipaul["pov"], naipaul["lang"], naipaul["v"]), ("1945–1990", "ich", "en", 2))
        self.assertEqual(naipaul["axes"], [3] * 8, "existing axes stay")
        small = rows["kleines buch|unbekannt"]
        self.assertTrue(small["known"] and small["from_description"])
        self.assertEqual(small["axes"], [2] * 8, "a book without DNA gets it from the description")
        self.assertEqual(len(searched), 1, "unknown without description: Google Search")
        self.assertFalse(rows["geheim|niemand"]["known"])
        self.assertIn("more_tried", rows["geheim|niemand"])
        self.assertEqual((r["done"], r["from_description"], r["unknown"], r["searched"]), (2, 1, 1, 1))
        again = self.themes.run(self.d1, self.items, lambda keys: {}, self.now + 1000, lambda: 0, 1, ask_ai=self.answer, search=lambda p: "")
        self.assertEqual(again["pending"], 0, "unknown one waits RETRY_DAYS")


class AxesFormats(unittest.TestCase):
    def test_groq_formats_count(self):
        self.assertEqual(ai.axis_values({"Schwere": 4, "Tempo": "2"}), [4.0, 2.0])
        self.assertEqual(ai.axis_values([[1, 2, 3]]), [1.0, 2.0, 3.0])
        self.assertEqual(ai.axis_values("4, 2,5"), [4.0, 2.5])
        self.assertEqual(ai.axis_values(["x"]), [])
        self.assertEqual(ai.axis_values(None), [])


class SchemaRequiresAxes(unittest.TestCase):
    def test_axes_and_tags_required(self):
        # gemini-3.8-flash left "a" out (null) when it was optional
        required = ai.schema(["x"], 8, 8)["items"]["required"]
        self.assertIn("a", required)
        self.assertIn("s", required)


class FirstYear(unittest.TestCase):
    def test_earliest_year_unless_a_single_source_slips(self):
        self.assertEqual(lookup.first_year([1876, 1876, 1864]), 1876, "Tom Sawyer: the AI alone says 1864")
        self.assertEqual(lookup.first_year([2014, 1813]), 1813, "two sources disagree: the earlier one (edition vs. first edition)")
        self.assertEqual(lookup.first_year([2006, 2005, 2001]), 2005, "two agree within a year")
        self.assertEqual(lookup.first_year([0, 1963]), 1963)
        self.assertEqual(lookup.first_year([]), 0)


class GeminiRequests(unittest.TestCase):
    """What Gemini accepts as answer format, and what the report says when it refuses"""

    def test_no_empty_value_in_any_enum(self):
        import themes

        def enums(node):
            if isinstance(node, dict):
                if "enum" in node:
                    yield node["enum"]
                for v in node.values():
                    yield from enums(v)
            elif isinstance(node, list):
                for v in node:
                    yield from enums(v)
        for answer_format in (themes.schema(TAGS, 8, 8), ai.schema(TAGS, 8, 8)):
            for values in enums(answer_format):
                self.assertNotIn("", values)

    def test_reason_for_400_in_the_report(self):
        error = urllib.error.HTTPError("u", 400, 'Bad Request: {"error": {"code": 400, "message": "enum[9]: cannot be empty"}}', {}, None)
        self.assertEqual(ai._reason(error), "enum[9]: cannot be empty")

    def test_short_embedding_error(self):
        import content
        text = 'Gemini-Embeddings nicht erreichbar (gemini-embedding-001: HTTP Error 429: Too Many Requests: {\n "error": {\n "message": "You exceeded your current quota, please check. More"'
        self.assertEqual(content.short_error(text),
                         "Gemini-Embeddings nicht erreichbar (gemini-embedding-001: HTTP Error 429: Too Many Requests – You exceeded your current quota, please check")


class NonLatinTitles(unittest.TestCase):
    """Cyrillic and Japanese titles: the AI's echo is checked like any other title"""

    def test_same_title(self):
        self.assertTrue(ai.same_title("Преступление и наказание", "Преступление и наказание"))
        self.assertTrue(ai.same_title("嫌われる勇気 / The Courage to Be Disliked", "嫌われる勇気"))
        self.assertFalse(ai.same_title("Война и мир", "Преступление и наказание"))
        self.assertFalse(ai.same_title("", "Преступление и наказание"))

    def test_hardcover_title_not_empty(self):
        from sources import normal_title
        self.assertEqual(normal_title("Преступление и наказание"), "преступление и наказание")
        self.assertNotEqual(normal_title("Война и мир"), normal_title("Преступление и наказание"))


def search_payload(*docs):
    return {"search": {"results": {"hits": [{"document": d} for d in docs]}}}


class AuthorsByTitle(unittest.TestCase):
    """Books with a title only (a friend's Goodreads live shelf): author from Hardcover"""

    def test_exact_title_most_read(self):
        from sources import author_by_title
        payload = search_payload({"title": "Die schönste Version", "author_names": ["Ruth-Maria Thomas"], "users_count": 900},
                                 {"title": "Die schönste Version meiner selbst", "author_names": ["Jemand"], "users_count": 5000},
                                 {"title": "Die schönste Version", "author_names": ["Andere"], "users_count": 10})
        self.assertEqual(author_by_title(payload, "Die schönste Version"), "Ruth-Maria Thomas")

    def test_unclear_or_missing(self):
        from sources import author_by_title
        tie = search_payload({"title": "Heimat", "author_names": ["A"], "users_count": 100},
                             {"title": "Heimat", "author_names": ["B"], "users_count": 80})
        self.assertEqual(author_by_title(tie, "Heimat"), "")
        self.assertEqual(author_by_title(search_payload(), "Heimat"), "")

    def test_each_title_once_and_saved(self):
        d1 = fake_d1()
        for sql in lookup.TABLES:
            d1(sql)
        asked = []

        class FakeHc:
            def ask(self, query, variables):
                asked.append(variables["q"])
                return search_payload({"title": "Die schönste Version", "author_names": ["Ruth-Maria Thomas"], "users_count": 9})
        now = lookup.TITLE_AUTHORS_SINCE + 1000
        out = lookup.authors_by_title(d1, FakeHc(), [{"title": "Die schönste Version"}, {"title": "Gibt es nicht"}], now)
        self.assertEqual((out["asked"], out["found"]), (2, 1))
        rows = {r["title"]: r["author"] for r in d1("SELECT title, author FROM title_authors")}
        self.assertEqual(rows, {"Die schönste Version": "Ruth-Maria Thomas", "Gibt es nicht": ""})
        # next night: found ones never again, unknown ones only after two weeks
        lookup.authors_by_title(d1, FakeHc(), [{"title": "Die schönste Version"}, {"title": "Gibt es nicht"}], now + 86400000)
        self.assertEqual(len(asked), 2)
        lookup.authors_by_title(d1, FakeHc(), [{"title": "Gibt es nicht"}], now + 15 * 86400000)
        self.assertEqual(asked[-1], "Gibt es nicht")

    def test_series_title_takes_the_series_author_and_old_rows_are_asked_again(self):
        from sources import author_of_series, goodreads_series
        self.assertEqual(goodreads_series("Himmel und Hölle (Noughts & Crosses, #1)"), "Noughts & Crosses")
        self.assertEqual(goodreads_series("Himmel und Hölle"), "")
        both = search_payload({"name": "Noughts and Crosses", "author_name": "Malorie Blackman"},
                              {"name": "Noughts & Crosses", "author_name": "Malorie Blackman"},
                              {"name": "Noughts & Crosses Graphic Novels", "author_name": "Someone Else"})
        self.assertEqual(author_of_series(both, "Noughts & Crosses"), "Malorie Blackman")
        rival = search_payload({"name": "Crosses", "author_name": "A"}, {"name": "Crosses", "author_name": "B"})
        self.assertEqual(author_of_series(rival, "Crosses"), "", "two series of that name: no guess")
        d1 = fake_d1()
        for sql in lookup.TABLES:
            d1(sql)
        title = "Himmel und Hölle (Noughts & Crosses, #1)"
        d1("INSERT INTO title_authors (title, author, checked) VALUES (?, ?, ?)", [title, "Alice Munro", lookup.TITLE_AUTHORS_SINCE - 1])
        asked = []

        class FakeHc:
            def ask(self, query, variables):
                asked.append((query, variables["q"]))
                if "Series" in query:
                    return search_payload({"name": "Noughts & Crosses", "author_name": "Malorie Blackman"})
                return search_payload({"title": "Himmel und Hölle", "author_names": ["Alice Munro"], "users_count": 50})
        out = lookup.authors_by_title(d1, FakeHc(), [{"title": title}], lookup.TITLE_AUTHORS_SINCE + 1000)
        self.assertEqual(asked, [(lookup.SERIES_SEARCH, "Noughts & Crosses")])
        self.assertEqual(out["names"], [f"{title} – Malorie Blackman"])
        self.assertEqual(d1("SELECT author FROM title_authors")[0]["author"], "Malorie Blackman")


if __name__ == "__main__":
    unittest.main()


class ReadLimit(unittest.TestCase):
    """The engine's share of the D1 day limit (connection.py, like engine/read_budget.mjs)."""

    def test_no_query_once_the_limit_is_reached(self):
        import tempfile
        import connection
        with tempfile.TemporaryDirectory() as folder:
            file = os.path.join(folder, "reads.txt")
            Path(file).write_text("500")
            env = {"CLOUDFLARE_ACCOUNT_ID": "a", "CLOUDFLARE_API_TOKEN": "t", "D1_DATABASE_ID": "d",
                   "ENGINE_READ_LIMIT": "500", "ENGINE_READS_FILE": file}
            sent = []
            with unittest.mock.patch.dict(os.environ, env), unittest.mock.patch.object(connection, "_post", lambda *a, **k: sent.append(a)):
                with self.assertRaises(connection.ReadLimitReached) as caught:
                    connection.d1("SELECT 1")
            self.assertIn(connection.READ_LIMIT_MARK, str(caught.exception))
            self.assertEqual(sent, [])

    def test_rows_read_are_added_to_the_shared_counter(self):
        import tempfile
        import connection
        with tempfile.TemporaryDirectory() as folder:
            file = os.path.join(folder, "reads.txt")
            env = {"CLOUDFLARE_ACCOUNT_ID": "a", "CLOUDFLARE_API_TOKEN": "t", "D1_DATABASE_ID": "d",
                   "ENGINE_READ_LIMIT": "1000", "ENGINE_READS_FILE": file}
            answer = {"success": True, "result": [{"results": [{"n": 1}], "meta": {"rows_read": 300}}]}
            with unittest.mock.patch.dict(os.environ, env), unittest.mock.patch.object(connection, "_post", lambda *a, **k: answer):
                self.assertEqual(connection.d1("SELECT 1"), [{"n": 1}])
                connection.d1("SELECT 2")
            self.assertEqual(Path(file).read_text(), "600")
            # without a limit nothing is written
            os.remove(file)
            env.pop("ENGINE_READ_LIMIT")
            with unittest.mock.patch.dict(os.environ, env), unittest.mock.patch.object(connection, "_post", lambda *a, **k: answer):
                os.environ.pop("ENGINE_READ_LIMIT", None)
                connection.d1("SELECT 3")
            self.assertFalse(os.path.exists(file))
