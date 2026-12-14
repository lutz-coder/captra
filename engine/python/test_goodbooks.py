"""goodbooks-10k: neighbours from the ratings (goodbooks.py) and the lane "Leser:innen mochten auch" (readers.py)."""

import unittest

import numpy as np
from scipy import sparse

import goodbooks
from readers import liked_by_readers, match


def likes(pairs, users, books):
    rows, cols = zip(*pairs)
    return sparse.csr_matrix((np.ones(len(pairs), dtype=np.float32), (rows, cols)), shape=(users, books))


class Neighbours(unittest.TestCase):
    def test_books_liked_by_the_same_readers(self):
        # books 0 and 1: liked by readers 0–29 together; book 2 by others; book 3 by the same author as book 0
        pairs = [(u, 0) for u in range(30)] + [(u, 1) for u in range(30)] + [(u, 2) for u in range(30, 60)] + [(u, 3) for u in range(30)]
        near = goodbooks.neighbours(likes(pairs, 60, 4), ["A", "B", "C", "A"], min_shared=5)
        self.assertEqual([j for j, _ in near[0]], [1])      # not 2 (other readers), not 3 (same author)
        self.assertEqual([j for j, _ in near[2]], [])

    def test_few_shared_readers_and_other_languages_do_not_count(self):
        pairs = [(u, 0) for u in range(30)] + [(u, 1) for u in range(3)] + [(u, 2) for u in range(30)]
        near = goodbooks.neighbours(likes(pairs, 30, 3), ["A", "B", "C"], readable=[True, True, False], min_shared=5)
        self.assertEqual(near[0], [])

    def test_rows_name_the_neighbours_by_key(self):
        books = [{"key": "a|x", "alt": "", "title": "A", "author": "X", "year": 2000, "ratings": 9},
                 {"key": "b|y", "alt": "", "title": "B", "author": "Y", "year": 0, "ratings": 5}]
        row = goodbooks.rows(books, [[(1, 0.5)], []])[0]
        self.assertEqual(row[-1], '[["b|y",0.5]]')

    def test_series_addition_dropped_and_first_author(self):
        import csv, io, tempfile, os
        text = io.StringIO()
        w = csv.writer(text)
        w.writerow(["book_id", "authors", "title", "original_title", "original_publication_year", "language_code", "work_ratings_count"])
        w.writerow([1, "J.K. Rowling, Mary GrandPré", "Harry Potter and the Sorcerer's Stone (Harry Potter, #1)",
                    "Harry Potter and the Philosopher's Stone", "1997.0", "eng", "100"])
        with tempfile.NamedTemporaryFile("w", suffix=".csv", delete=False) as f:
            f.write(text.getvalue())
        try:
            b = goodbooks.read_books(f.name)[0]
        finally:
            os.unlink(f.name)
        self.assertEqual((b["title"], b["author"], b["year"]), ("Harry Potter and the Sorcerer's Stone", "J.K. Rowling", 1997))
        self.assertEqual(b["key"], "harrypotterandthesorcerersstone|rowling")
        self.assertEqual(b["alt"], "harrypotterandthephilosophersstone|rowling")


class Readers(unittest.TestCase):
    GB = {"derkleineprinz|saintexupery": {"as": "thelittleprince|saintexupery", "near": [["demian|hesse", 0.2], ["1984|orwell", 0.1]]},
          "1984|orwell": {"as": "1984|orwell", "near": [["demian|hesse", 0.1]]},
          "steppenwolf|hesse": {"as": "steppenwolf|hesse", "near": [["demian|hesse", 0.3]]}}

    def test_only_liked_books_count_and_five_stars_weigh_more(self):
        before = [{"key": "derkleineprinz|saintexupery", "title": "Der kleine Prinz", "stars": 5},
                  {"key": "steppenwolf|hesse", "title": "Steppenwolf", "stars": 3}]
        liked = liked_by_readers(self.GB, before)
        self.assertAlmostEqual(liked["demian|hesse"]["score"], 0.4)
        self.assertEqual(liked["demian|hesse"]["because"], ["Der kleine Prinz"])
        self.assertIn("1984|orwell", liked)   # one of your books: a hit in the time-travel test when read later

    def test_match_by_key_work_or_your_book(self):
        liked = {"demian|hesse": {"score": 1, "because": []}, "1984|orwell": {"score": 2, "because": []}}
        self.assertEqual(match({"key": "x|hesse", "work": "demian|hesse"}, liked, self.GB)["score"], 1)
        self.assertEqual(match({"key": "1984|orwell"}, liked, self.GB)["score"], 2)
        self.assertIsNone(match({"key": "other|x"}, liked, self.GB))


if __name__ == "__main__":
    unittest.main()
