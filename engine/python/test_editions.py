"""Your editions by ISBN (editions.py), with made-up answers of the German National Library and Hardcover."""

import json
import unittest

import editions
import lookup
from test_lookup import AXES, TAGS, fake_d1

NOW = 1_764_633_600_000
KEY = "lieben lernen|hooks"
BOOK = {"key": KEY, "title": "Lieben lernen", "author": "bell hooks", "year": 2002, "isbn": "9783365000199", "dnaKey": "lieben lernen|hooks"}


def marc(isbn, title, author, original="", language=""):
    extra = f'<datafield tag="240" ind1="1" ind2="0"><subfield code="a">{original}</subfield></datafield>' if original else ""
    extra += f'<datafield tag="041" ind1="1" ind2=" "><subfield code="h">{language}</subfield></datafield>' if language else ""
    return (f'<record xmlns="http://www.loc.gov/MARC21/slim"><datafield tag="020" ind1=" " ind2=" "><subfield code="a">{isbn}</subfield></datafield>'
            f'<datafield tag="100" ind1="1" ind2=" "><subfield code="a">{author}</subfield></datafield>'
            f'<datafield tag="245" ind1="1" ind2="0"><subfield code="a">{title}</subfield></datafield>{extra}</record>')


COMMUNION = marc("9783365000199", "Lieben lernen", "hooks, bell", "Communion", "eng")


class HC:
    """Hardcover: books by ISBN, and by title only "Communion" """
    def __init__(self, by_isbn=None):
        self.by_isbn, self.isbns = by_isbn or {}, []

    def ask(self, query, variables):
        self.isbns.append(variables["isbns"])
        return {"editions": [{"isbn_13": i, "book": self.by_isbn[i]} for i in variables["isbns"] if i in self.by_isbn]}


def database(original="All About Love: New Visions", year=2000):
    d1 = fake_d1()
    for sql in lookup.TABLES:
        d1(sql)
    d1("INSERT INTO book_facts (key, series, n, original, year, born, checked) VALUES (?, 'Love Song to the Nation', 1, ?, ?, 1952, 1)", [KEY, original, year])
    d1("INSERT INTO book_briefs VALUES (?, 'x', ?, 1, 1)", [KEY, json.dumps({"known": True, "original": original, "en": original})])
    d1("INSERT INTO book_dna (key, dna, checked) VALUES (?, '{}', 1)", [BOOK["dnaKey"]])
    return d1


def run(d1, xml="", hc=None, books=(BOOK,), **more):
    items = {"book_brief": [], "hardcover": [{"key": b["key"], "title": b["title"], "author": b["author"], "original": "All About Love"} for b in books],
             "editions": [dict(b) for b in books]}
    urls = []

    def get(url):
        urls.append(url)
        return f"<r>{xml}</r>"
    report = editions.run(d1, lookup.read, lookup.write, hc or HC(), items, NOW, lambda: 0, 100, lambda *_: None, get, **more)
    return report, items, urls


class WrongBook(unittest.TestCase):
    def test_original_of_the_national_library_replaces_the_mix_up(self):
        d1 = database()
        report, items, urls = run(d1, COMMUNION)
        self.assertEqual(report["corrected"], ["Lieben lernen (war All About Love: New Visions, ist Communion)"])
        self.assertEqual([items["book_brief"][0]["original"], items["hardcover"][0]["original"]], ["Communion", "Communion"])
        for table in ("book_facts", "book_briefs", "book_dna"):
            self.assertEqual(d1(f"SELECT COUNT(*) AS n FROM {table}")[0]["n"], 0, table)
        # the next night: nothing asked again, nothing forgotten again, the right original still goes along
        d1("INSERT INTO book_facts (key, series, n, original, year, born, checked) VALUES (?, '', 0, 'All About Love', 2000, 1952, 1)", [KEY])
        report, items, urls = run(d1, COMMUNION)
        self.assertEqual((report["asked"], report["corrected"], urls), (0, [], []))
        self.assertEqual(items["hardcover"][0]["original"], "Communion")

    def test_same_title_spelled_differently_stays(self):
        d1 = database("Communion: The Female Search for Love", 2002)
        self.assertEqual(run(d1, COMMUNION)[0]["corrected"], [])
        self.assertEqual(d1("SELECT COUNT(*) AS n FROM book_facts")[0]["n"], 1)

    def test_other_languages_need_the_year_too(self):
        edition = {"original": "Prestuplenie i nakazanie", "language": "ru", "hc_title": "", "hc_year": 0}
        book = {"title": "Schuld und Sühne", "year": 1866}
        facts = {"original": "Преступление и наказание", "year": 1866}
        self.assertEqual(editions.true_original(edition, book, facts, "Crime and Punishment"), "")
        self.assertEqual(editions.true_original(edition, book, {**facts, "year": 1880}, "The Brothers Karamazov"), "Prestuplenie i nakazanie")

    def test_hardcover_by_isbn_only_with_the_year_of_goodreads(self):
        hc = HC({BOOK["isbn"]: {"id": 7, "title": "Communion", "release_year": 2002, "users_count": 9}})
        self.assertEqual(run(database(), "", hc)[0]["corrected"], ["Lieben lernen (war All About Love: New Visions, ist Communion)"])
        hc = HC({BOOK["isbn"]: {"id": 7, "title": "Communion", "release_year": 2011, "users_count": 9}})
        self.assertEqual(run(database(), "", hc)[0]["corrected"], [])

    def test_nothing_is_forgotten_without_an_ai(self):
        d1 = database()
        self.assertEqual(run(d1, COMMUNION, can_ask=False)[0]["corrected"], [])
        self.assertEqual(len(run(d1, COMMUNION)[0]["corrected"]), 1)   # caught up as soon as there is one


class Asking(unittest.TestCase):
    def test_only_german_isbns_go_to_the_national_library_in_batches(self):
        books = [{**BOOK, "key": f"b{i}|x", "isbn": f"97833650001{i:02d}"} for i in range(12)] + [{**BOOK, "key": "en|x", "isbn": "9780062959362"}]
        hc = HC()
        report, _, urls = run(database(), COMMUNION, hc, books)
        self.assertEqual((report["asked"], len(urls), len(hc.isbns)), (13, 2, 1))
        self.assertNotIn("9780062959362", "".join(urls))

    def test_an_error_is_reported_and_asked_again(self):
        d1 = database()

        def broken(url):
            raise OSError("HTTP Error 429")
        report = editions.look_up(self.prepared(d1), lookup.write, HC(), [BOOK], {}, NOW, lambda: 0, 100, lambda *_: None, broken)
        self.assertIn("429", report["error"])
        self.assertEqual(d1("SELECT COUNT(*) AS n FROM book_editions")[0]["n"], 0)
        self.assertEqual(run(d1, COMMUNION)[0]["dnb"], 1)

    def prepared(self, d1):
        d1(editions.TABLE)
        return d1

    def test_missing_author_and_german_title_come_from_the_edition(self):
        d1 = database("Communion", 2002)
        d1("INSERT INTO works (work, original, title_en, title_de, author, year, created) VALUES ('x', 'Communion', '', '', 'bell hooks', 2002, 1)")
        nameless = {**BOOK, "key": "lieben lernen|", "author": ""}
        run(d1, COMMUNION, books=(BOOK, nameless))
        self.assertEqual(d1("SELECT title_de FROM works")[0]["title_de"], "Lieben lernen")
        self.assertEqual(d1("SELECT author FROM title_authors")[0]["author"], "bell hooks")

    def test_titles_alike(self):
        for a, b, same in [("Communion", "All About Love: New Visions", False), ("Hello beautiful", "Hello Beautiful: A Novel", True), ("Salvation", "Communion", False)]:
            self.assertEqual(editions.alike(a, b), same, (a, b))


class WholeLookup(unittest.TestCase):
    def test_the_brief_is_asked_again_with_the_right_title_in_the_same_run(self):
        d1, prompts = database(), []

        def ask_ai(prompt, schema):
            prompts.append(prompt)
            return json.dumps([{"n": 1, "t": "Lieben lernen", "k": 1, "o": "All About Love", "en": "Communion", "de": "Lieben lernen", "j": 2002, "g": 1952,
                                "a": [2, 3, 4, 2, 3, 2, 5, 3], "s": []}]), "gemini", "gemini-test"
        items = {"now": NOW, "axes": AXES, "tags": TAGS, "book_brief": [], "hardcover": [], "editions": [BOOK]}
        b = lookup.run(items, d1=d1, ask_ai=ask_ai, sleep=lambda *_: None, hardcover_an=False,
                       dnb_get=lambda url: f"<r>{COMMUNION}</r>")
        self.assertIn("Originaltitel „Communion“", prompts[0])
        row = d1("SELECT original, year FROM book_facts")[0]
        self.assertEqual((row["original"], row["year"]), ("Communion", 2002))   # the edition wins over the AI
        text = lookup.report_text(b)
        self.assertIn("| Deine Ausgaben (ISBN) | 1 | 1 | 0 | DNB 1, davon mit Originaltitel 1, Hardcover 0 |", text)
        self.assertIn("neu nachgeschlagen: Lieben lernen", text)


if __name__ == "__main__":
    unittest.main()
