"""goodbooks-10k: "readers who liked this book also liked …" for the 10,000 most rated books on Goodreads (until 2017).

The data set (github.com/zygmuntz/goodbooks-10k, CC BY-SA 4.0) has six million ratings of 53,424 readers. Open Library
has no such data (its reading logs have no reader column), so this is the only source for books that the same
people liked. Nothing is scraped: it is a published data set, downloaded once.

Run by hand (.github/workflows/goodbooks.yml), not every night: it downloads the files, computes for every book the
20 books its readers liked most often too, and writes ONE row per book into the table goodbooks (10,000 rows, the
neighbours as JSON in the row). The six million ratings never go into D1.

The engine then reads only the rows of the books you liked (server/goodbooks.js): a few hundred rows per night.

Usage:  python engine/python/goodbooks.py [folder with books.csv and ratings.csv]
"""

import csv
import json
import os
import sys
import time
import urllib.request
from pathlib import Path

import numpy as np
from scipy import sparse

sys.path.insert(0, str(Path(__file__).parent))
from sources import short_title, work_key  # noqa: E402

# the files of the data set at a fixed commit (the same data on every run)
COMMIT = "6dd165b555a7b47b2dd36743a425776e641ff50c"
URL = f"https://raw.githubusercontent.com/zygmuntz/goodbooks-10k/{COMMIT}/{{name}}"

LIKED = 4          # a rating of 4 or 5 stars = liked
NEIGHBOURS = 20    # this many similar books per book
MIN_SHARED = 15    # at least this many readers liked both books (fewer is chance)
SHRINK = 25        # fewer shared readers weigh less: score × shared / (shared + SHRINK)
POPULAR = 0.75     # the neighbour's readers count to this power: 0.5 (cosine) put Harry Potter next to everything
LANGUAGES = {"", "eng", "en-US", "en-GB", "en-CA", "en", "ger", "deu"}   # neighbours only in a language you can read
BLOCK = 500        # books per step of the matrix product (memory)

TABLE = ("CREATE TABLE IF NOT EXISTS goodbooks (key TEXT PRIMARY KEY, alt TEXT NOT NULL, title TEXT NOT NULL, "
         "author TEXT NOT NULL, year INTEGER NOT NULL, ratings INTEGER NOT NULL, similar TEXT NOT NULL, "
         "stocked INTEGER NOT NULL)")
INDEXES = ["CREATE INDEX IF NOT EXISTS goodbooks_alt ON goodbooks (alt)",
           "CREATE INDEX IF NOT EXISTS goodbooks_stock ON goodbooks (stocked, ratings)"]


def download(folder):
    folder = Path(folder)
    folder.mkdir(parents=True, exist_ok=True)
    for name in ("books.csv", "ratings.csv"):
        target = folder / name
        if not target.exists():   # via a temporary name: a broken download never counts as the file (cache)
            part = folder / f"{name}.part"
            urllib.request.urlretrieve(URL.format(name=name), part)
            part.replace(target)
    return folder


def first_author(authors):
    """'J.K. Rowling, Mary GrandPré' → 'J.K. Rowling' (illustrators and translators come after the author)"""
    return str(authors or "").split(",")[0].strip()


def read_books(path):
    """books.csv → list of {id, key, alt, title, author, year, ratings} in the order of book_id (1 … 10000)"""
    books = []
    with open(path, newline="", encoding="utf-8") as f:
        for row in csv.DictReader(f):
            author = first_author(row["authors"])
            title = short_title(row["title"].strip())   # the English edition, without "(Series, #1)"
            original = (row["original_title"] or "").strip()
            try:
                year = int(float(row["original_publication_year"]))
            except ValueError:
                year = 0
            key = work_key(title, author)
            alt = work_key(original, author) if original else key
            books.append({"id": int(row["book_id"]), "key": key, "readable": row["language_code"].strip() in LANGUAGES, "alt": alt if alt != key else "",
                          "title": title, "author": author, "year": year, "ratings": int(row["work_ratings_count"] or 0)})
    books.sort(key=lambda b: b["id"])
    return books


def read_likes(path, n_books):
    """ratings.csv → sparse matrix readers × books, 1 where the reader liked the book"""
    users, items = [], []
    with open(path, newline="") as f:
        reader = csv.reader(f)
        next(reader)
        for user, book, rating in reader:
            if int(rating) >= LIKED:
                users.append(int(user) - 1)
                items.append(int(book) - 1)
    data = np.ones(len(users), dtype=np.float32)
    return sparse.csr_matrix((data, (users, items)), shape=(max(users) + 1, n_books))


def neighbours(likes, authors, readable=None, k=NEIGHBOURS, min_shared=MIN_SHARED, shrink=SHRINK, popular=POPULAR, block=BLOCK):
    """For every book the k books most often liked by the same readers: shared / (√readers × neighbour's readers^popular),
damped for few shared readers. Books by the same author are left out (those come from "Mehr von Autor:innen, die du
magst" and "Reihe weiterlesen"), and books in other languages (Persian, Arabic …: readable False).
→ list (per book) of [(index, score)], best first"""
    by_book = likes.T.tocsr()
    count = np.asarray(likes.sum(axis=0)).ravel()
    count = np.maximum(count, 1)
    authors = np.asarray([a.lower() for a in authors])
    other_language = ~np.asarray(readable if readable is not None else [True] * len(authors), dtype=bool)
    result = []
    for start in range(0, by_book.shape[0], block):
        shared = (by_book[start:start + block] @ likes).toarray()   # block × books: readers who liked both
        for row, i in enumerate(range(start, min(start + block, by_book.shape[0]))):
            s = shared[row]
            score = s / (np.sqrt(count[i]) * count ** popular) * s / (s + shrink)
            score[(s < min_shared) | (authors == authors[i]) | other_language] = 0
            score[i] = 0
            top = np.argsort(-score)[:k]
            result.append([(int(j), round(float(score[j]), 4)) for j in top if score[j] > 0])
    return result


def rows(books, near):
    return [(b["key"], b["alt"], b["title"], b["author"], b["year"], b["ratings"],
             json.dumps([[books[j]["key"], s] for j, s in near[i]], separators=(",", ":")))
            for i, b in enumerate(books)]


def save(d1, table_rows, per_statement=12):
    """One row per book. INSERT OR REPLACE keeps "stocked" at 0 only for new books: books already in the stock
keep the mark (it is read back first)."""
    d1(TABLE)
    for sql in INDEXES:
        d1(sql)
    stocked = {r["key"] for r in (d1("SELECT key FROM goodbooks WHERE stocked = 1") or [])}
    seen = set()
    unique = [r for r in table_rows if not (r[0] in seen or seen.add(r[0]))]   # two editions of one work: the first (more ratings)
    for i in range(0, len(unique), per_statement):
        part = unique[i:i + per_statement]
        values = ",".join("(?, ?, ?, ?, ?, ?, ?, ?)" for _ in part)
        params = [x for r in part for x in (*r, 1 if r[0] in stocked else 0)]
        d1(f"INSERT OR REPLACE INTO goodbooks (key, alt, title, author, year, ratings, similar, stocked) VALUES {values}", params)
    return len(unique)


def main(folder):
    from connection import d1, d1_ready
    started = time.time()
    folder = download(folder)
    books = read_books(folder / "books.csv")
    likes = read_likes(folder / "ratings.csv", len(books))
    near = neighbours(likes, [b["author"] for b in books], [b["readable"] for b in books])
    with_near = sum(1 for n in near if n)
    print(f"goodbooks: {len(books)} books, {likes.shape[0]} readers, {int(likes.sum())} likes, "
          f"{with_near} books with neighbours ({time.time() - started:.0f} s)")
    if not d1_ready():
        print("No D1 credentials: computed only, nothing saved.")
        return
    saved = save(d1, rows(books, near))
    print(f"goodbooks: {saved} rows saved ({time.time() - started:.0f} s)")


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else os.environ.get("GOODBOOKS_DIR", "goodbooks-data"))
