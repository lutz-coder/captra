"""Tests for the report-only test "Leser:innen wie du" (reader_stars.py), with a tiny made-up data set."""
import random
import unittest

import numpy as np
from scipy import sparse

import reader_stars as rs
from sources import work_key


def data_set(n_books=60, seed=4):
    """Readers of two kinds: half love the even books, half the odd ones. You are of the even kind."""
    rng = random.Random(seed)
    rows, cols, values = [], [], []
    for reader in range(80):
        even = reader % 2 == 0
        for book in rng.sample(range(n_books), 30):
            rows.append(reader)
            cols.append(book)
            values.append(5 if (book % 2 == 0) == even else 2)
    matrix = sparse.csr_matrix((np.array(values, dtype=np.float32), (rows, cols)), shape=(80, n_books))
    index = {work_key(f"Book {i}", "Author"): i for i in range(n_books)}
    return index, matrix


def profile(n_books=60):
    books = []
    for i in range(n_books):
        books.append({"title": f"Book {i}", "author": "Author", "stars": 4.8 if i % 2 == 0 else 2.2,
                      "date_read": f"2024-{i // 28 + 1:02d}-{i % 28 + 1:02d}", "hc": {"rating": 3.9, "ratings": 50}})
    return {"profile": "person-1", "books": books}


class ReaderStarsTest(unittest.TestCase):
    def test_readers_like_you_beat_the_online_rating(self):
        r = rs.test(profile(), data_set())
        self.assertEqual((r["rated"], r["found"]), (60, 60))
        self.assertEqual(r["tested"], 60 - rs.MIN_BEFORE)
        by = {m["name"]: m for m in r["models"]}
        self.assertLess(by["Leser:innen wie du"]["error"], by["Online-Bewertung (heute)"]["error"] - 0.5)
        self.assertGreater(by["Leser:innen wie du"]["rho"], 0.8)
        text = "\n".join(rs.report({"profiles": [r]}))
        self.assertIn("die Leser:innen helfen deutlich", text)
        self.assertIn("60 von 60 bewerteten Büchern in goodbooks, 40 davon geschätzt", text)

    def test_found_by_the_english_title_and_each_book_once(self):
        index, _ = data_set()
        inp = {"books": [{"title": "Buch Null", "titles": {"en": "Book 0"}, "author": "Author", "stars": 4, "date_read": "2024-01-01"},
                         {"title": "Book 0", "author": "Author", "stars": 4, "date_read": "2024-01-02"},
                         {"title": "Unbekannt", "author": "Author", "stars": 4, "date_read": "2024-01-03"}]}
        self.assertEqual([(b["title"], c) for b, c in rs.matched(inp, index)], [("Buch Null", 0)])

    def test_too_few_books_and_missing_files(self):
        r = rs.test({"profile": "p", "books": profile()["books"][:25]}, data_set())
        self.assertNotIn("models", r)
        self.assertIn("zu wenige", "\n".join(rs.report({"profiles": [r]})))
        self.assertIn("fehlen", "\n".join(rs.report(rs.run([profile()], folder="/nonexistent"))))


if __name__ == "__main__":
    unittest.main()
