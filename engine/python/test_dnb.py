"""German titles checked at the German National Library (dnb.py)."""

import sqlite3
import unittest

import dnb

ANSWER = """<searchRetrieveResponse xmlns="http://www.loc.gov/zing/srw/"><records><record><recordData>
<record xmlns="http://www.loc.gov/MARC21/slim">
<datafield tag="020" ind1=" " ind2=" "><subfield code="a">978-3-518-46820-4 kart. : EUR 12.00</subfield></datafield>
<datafield tag="100" ind1="1" ind2=" "><subfield code="a">Hesse, Hermann</subfield></datafield>
<datafield tag="245" ind1="1" ind2="0"><subfield code="a">Der Steppenwolf</subfield><subfield code="b">Roman</subfield></datafield>
<datafield tag="264" ind1=" " ind2="1"><subfield code="b">Suhrkamp</subfield><subfield code="c">2017</subfield></datafield>
</record></recordData></record></records></searchRetrieveResponse>"""
EMPTY = '<searchRetrieveResponse xmlns="http://www.loc.gov/zing/srw/"><numberOfRecords>0</numberOfRecords></searchRetrieveResponse>'


def memory_d1():
    con = sqlite3.connect(":memory:")
    unittest.addModuleCleanup(con.close)
    con.row_factory = sqlite3.Row
    con.execute("CREATE TABLE works (work TEXT PRIMARY KEY, original TEXT, title_en TEXT, title_de TEXT, author TEXT, year INTEGER, created INTEGER)")

    def d1(sql, params=()):
        return [dict(r) for r in con.execute(sql, params).fetchall()]
    return d1


class Records(unittest.TestCase):
    def test_marc_record(self):
        r = dnb.records(ANSWER)[0]
        self.assertEqual(r, {"title": "Der Steppenwolf", "authors": ["Hermann Hesse"], "isbn": "9783518468204", "isbns": ["9783518468204"],
                             "publisher": "Suhrkamp", "year": 2017, "original": "", "language": ""})

    def test_match_needs_title_and_author(self):
        found = dnb.records(ANSWER)
        self.assertTrue(dnb.best_match(found, "Der Steppenwolf", "Hermann Hesse"))
        self.assertIsNone(dnb.best_match(found, "Der Steppenwolf", "Anna Müller"))
        self.assertIsNone(dnb.best_match(found, "Die Steppenwölfin", "Hermann Hesse"))

    def test_wildcards_left_out(self):
        url = dnb.search_url("Ist das ein Mensch?", "Primo Levi")
        self.assertIn("tit%3DIst+and+tit%3Ddas+and+tit%3Dein+and+tit%3DMensch+and+per%3DLevi", url)
        self.assertNotIn("%3F", url)

    def test_search_url(self):
        self.assertIn("tit%3DDer+and+tit%3DSteppenwolf+and+per%3DHesse", dnb.search_url("Der Steppenwolf: Roman", "Hermann Hesse"))
        self.assertIn("per%3DExup%C3%A9ry", dnb.search_url("Der kleine Prinz", "Antoine de Saint-Exupéry"))


class Run(unittest.TestCase):
    def test_found_missing_and_german_originals(self):
        d1 = memory_d1()
        d1("INSERT INTO works VALUES ('steppenwolf|hesse', 'Steppenwolf', '', 'Der Steppenwolf', 'Hermann Hesse', 1927, 0)")
        d1("INSERT INTO works VALUES ('madeup|doe', 'Made Up', '', 'Ausgedacht', 'Jane Doe', 2020, 0)")
        d1("INSERT INTO works VALUES ('dervorleser|schlink', 'Der Vorleser', 'The Reader', 'Der Vorleser', 'Bernhard Schlink', 1995, 0)")
        answers = {"Steppenwolf": ANSWER, "Ausgedacht": EMPTY}
        get = lambda url: next(v for k, v in answers.items() if k in url)
        report = dnb.run(d1, now=10, sleep=lambda *_: None, get=get)
        self.assertEqual((report["asked"], report["found"], report["missing"], report["german_original"]), (2, 1, 1, 1))
        rows = {r["work"]: r for r in d1("SELECT * FROM dnb_titles")}
        self.assertEqual(rows["steppenwolf|hesse"]["found"], 1)
        self.assertEqual(rows["steppenwolf|hesse"]["isbn"], "9783518468204")
        self.assertEqual(rows["madeup|doe"]["found"], 0)
        self.assertEqual(rows["dervorleser|schlink"]["found"], 1)
        # checked: not again tomorrow, the one not found again after RETRY_DAYS
        self.assertEqual(dnb.todo(d1, now=11), [])
        self.assertEqual([r["work"] for r in dnb.todo(d1, now=11 + dnb.RETRY_DAYS * 864e5)], ["madeup|doe"])

    def test_not_found_before_the_fix_checked_again(self):
        d1 = memory_d1()
        d1("INSERT INTO works VALUES ('sequestoèunuomo|levi', 'Se questo è un uomo', '', 'Ist das ein Mensch?', 'Primo Levi', 1947, 0)")
        dnb.run(d1, now=dnb.SEARCH_FIXED - 1000, sleep=lambda *_: None, get=lambda url: EMPTY)
        self.assertEqual(len(dnb.todo(d1, now=dnb.SEARCH_FIXED - 500)), 0)
        self.assertEqual(len(dnb.todo(d1, now=dnb.SEARCH_FIXED + 1)), 1)
        dnb.run(d1, now=dnb.SEARCH_FIXED + 1, sleep=lambda *_: None, get=lambda url: EMPTY)
        self.assertEqual(len(dnb.todo(d1, now=dnb.SEARCH_FIXED + 2)), 0)   # only once

    def test_failed_request_saves_nothing(self):
        d1 = memory_d1()
        d1("INSERT INTO works VALUES ('steppenwolf|hesse', 'Steppenwolf', '', 'Der Steppenwolf', 'Hermann Hesse', 1927, 0)")

        def broken(url):
            raise OSError("throttled")
        report = dnb.run(d1, now=10, sleep=lambda *_: None, get=broken)
        self.assertEqual(report["asked"], 0)
        self.assertIn("throttled", report["error"])
        self.assertEqual(d1("SELECT * FROM dnb_titles"), [])


if __name__ == "__main__":
    unittest.main()
