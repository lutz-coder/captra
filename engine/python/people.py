""""Leute wie du" (people like you).

Idea (as in the recommendations of big shops): other readers who rate books like you say something about
books you do not know yet.

What counts is not "do they like the book?" (the online rating already says that) but "do they like it MORE
than everybody else?". So every rating is compared with what one would expect:
    expected = average of all ratings of this book + (how generously this person usually rates)
    deviation = rating − expected
Similar people are those whose deviations match yours (they like the same books more or less than the crowd).
Per book only the NEIGHBOURS most similar people count.

How it runs:
  1. For your books and the candidates the engine fetches the newest ratings of other people from Hardcover
     (at most PER_BOOK per book, about 1 request per second).
  2. Test: for each of your books only with people found through books you read BEFORE (similar_readers).
  3. Candidates: the same value with all your books.
  4. Discover: what did your most similar people rate with 5 stars that you do not know? (discover)

Privacy: user ids exist only in memory during the run, none of it is stored or shown.
Only numbers per book go into the result. Your own Hardcover account is left out.
"""

import os
import time

import numpy as np

from connection import hardcover

PER_BOOK = 500          # this many ratings of other people per book
MIN_SHARED = 3       # someone must have this many earlier read books in common with you
NEIGHBORS = 50           # only the this many most similar people per book
MIN_PEOPLE = 3           # a book needs this many matching people for a value
SHRINK = 5          # few shared books = uncertain similarity, counted smaller
MAX_MINUTES = 20        # fetch for at most this long
PAUSE = 1.05            # Sekunden zwischen zwei Anfragen (Hardcover: 60 pro Minute)
DISCOVER_PEOPLE = 40    # this many most similar people for "Das lieben Leute wie du"
DISCOVER_LIST = 15

ME = "query Ich { me { id } }"
RATINGS_QUERY = """query Bewertungen($id: Int!, $limit: Int!) {
  user_books(where: {book_id: {_eq: $id}, rating: {_is_null: false}}, limit: $limit, order_by: {id: desc}) { user_id rating }
}"""
FAVORITES = """query Lieblinge($user: Int!) {
  user_books(where: {user_id: {_eq: $user}, rating: {_gte: 4.5}}, limit: 300, order_by: {id: desc}) {
    book_id
    book { title rating ratings_count contributions(limit: 1) { author { name } } }
  }
}"""


def _own_number():
    try:
        me = (hardcover(ME) or {}).get("me")
        me = me[0] if isinstance(me, list) and me else me
        return (me or {}).get("id")
    except Exception:
        return None


def hardcover_ids(books):
    ids = []
    for b in books:
        hid = (b.get("hc") or {}).get("id")
        if hid and hid not in ids:
            ids.append(hid)
    return ids


def fetch(ids, log=print):
    """→ ({hardcover_id: [(person, stars)]}, info) or (None, info) without a key / when Hardcover does not allow it."""
    info = {"books": len(ids), "abgerufen": 0, "error": ""}
    if not os.environ.get("HARDCOVER_TOKEN", "").strip():
        info["error"] = "kein Hardcover-Schlüssel"
        return None, info
    me = _own_number()
    result, start = {}, time.time()
    for hid in ids:
        if time.time() - start > MAX_MINUTES * 60:
            info["error"] = f"nach {MAX_MINUTES} Minuten aufgehört"
            break
        try:
            rows = (hardcover(RATINGS_QUERY, {"id": hid, "limit": PER_BOOK}) or {}).get("user_books") or []
        except Exception as error:
            if not result:   # the very first request fails: Hardcover probably does not allow it
                info["error"] = str(error)[:200]
                return None, info
            log(f"Leute wie du: Buch {hid} übersprungen ({error})")
            time.sleep(PAUSE)
            continue
        result[hid] = [(z["user_id"], float(z["rating"])) for z in rows
                         if z.get("rating") is not None and z.get("user_id") is not None and z["user_id"] != me]
        info["abgerufen"] += 1
        time.sleep(PAUSE)
    return result, info


class Reader:
    """All fetched ratings, with "expected" and "deviation" (see above)."""

    def __init__(self, ratings):
        self.ratings = ratings or {}
        all_items = [s for items in self.ratings.values() for _, s in items]
        self.total = float(np.mean(all_items)) if all_items else 3.5
        self.book_mean = {hid: float(np.mean([s for _, s in items])) for hid, items in self.ratings.items() if items}
        sums = {}
        for hid, items in self.ratings.items():
            for person, s in items:
                sums.setdefault(person, []).append(s - self.book_mean[hid])
        # how generously someone rates (compared to the book average), pulled a little towards the middle
        self.lenient = {p: float(np.sum(w) / (len(w) + 2)) for p, w in sums.items()}

    def deviation(self, hid, person, stars):
        return stars - self.book_mean[hid] - self.lenient.get(person, 0.0)


def _your_deviations(books, readers, until):
    """Your deviations for books 0..until-1: stars − book average − your generosity (only from these books)."""
    raw = {}
    for j in range(until):
        hid = (books[j].get("hc") or {}).get("id")
        if hid in readers.book_mean:
            raw[j] = books[j]["stars"] - readers.book_mean[hid]
    if not raw:
        return {}
    du = float(np.sum(list(raw.values())) / (len(raw) + 2))
    return {j: w - du for j, w in raw.items()}


def _people_index(books, readers):
    """Person → {Index deines Buchs: ihre Abweichung}"""
    index = {}
    for i, b in enumerate(books):
        hid = (b.get("hc") or {}).get("id")
        for person, s in readers.ratings.get(hid) or []:
            index.setdefault(person, {})[i] = readers.deviation(hid, person, s)
    return index


def _similarity(your, their, until):
    shared = [j for j in their if j < until and j in your]
    if len(shared) < MIN_SHARED:
        return 0.0, len(shared)
    a = np.array([your[j] for j in shared])
    b = np.array([their[j] for j in shared])
    norm = np.linalg.norm(a) * np.linalg.norm(b)
    if norm == 0:
        return 0.0, len(shared)
    return float(a @ b / norm) * len(shared) / (len(shared) + SHRINK), len(shared)


def _prediction(raters, hid, your, people_count, readers, until):
    """How much more than the crowd do your most similar people like this book? → (value or NaN, people)"""
    candidates = []
    for person, s in raters:
        similar, _ = _similarity(your, people_count.get(person, {}), until)
        if similar > 0:
            candidates.append((similar, readers.deviation(hid, person, s), person))
    candidates.sort(reverse=True)
    best = candidates[:NEIGHBORS]
    if len(best) < MIN_PEOPLE:
        return np.nan, []
    weight = np.array([k[0] for k in best])
    return float(weight @ np.array([k[1] for k in best]) / weight.sum()), [k[2] for k in best]


def similar_readers(books, ratings):
    """For every book (sorted by read date) the deviation of similar people, only from the past.

        → (values per book (NaN = too few people), counts)
    """
    values = [np.nan] * len(books)
    if not ratings:
        return values, {"mit_wert": 0, "people": 0}
    readers = Reader(ratings)
    people_count = _people_index(books, readers)
    counted = set()
    for i, b in enumerate(books):
        hid = (b.get("hc") or {}).get("id")
        if i < 10 or hid not in readers.book_mean:
            continue
        your = _your_deviations(books, readers, i)
        values[i], who = _prediction(readers.ratings[hid], hid, your, people_count, readers, i)
        counted.update(who)
    return values, {"mit_wert": int(np.sum(~np.isnan(np.array(values, dtype=float)))), "people": len(counted)}


def for_candidates(books, candidates, ratings):
    """The same value for candidates, with all your books. → {key: value}"""
    if not ratings:
        return {}
    readers = Reader(ratings)
    people_count = _people_index(books, readers)
    your = _your_deviations(books, readers, len(books))
    result = {}
    for k in candidates:
        hid = (k.get("hc") or {}).get("id")
        if hid in readers.book_mean:
            value, _ = _prediction(readers.ratings[hid], hid, your, people_count, readers, len(books))
            if value == value:
                result[k["key"]] = value
    return result


def most_similar(books, ratings, count=DISCOVER_PEOPLE):
    """The most similar people over all your books → [(similarity, person)]"""
    readers = Reader(ratings)
    people_count = _people_index(books, readers)
    your = _your_deviations(books, readers, len(books))
    items = [(_similarity(your, their, len(books))[0], p) for p, their in people_count.items()]
    return sorted([x for x in items if x[0] > 0], reverse=True)[:count]


def discover(books, candidates, ratings, log=print):
    """"Das lieben Leute wie du": 5-star books of your most similar people that you do not know.

        → [{title, author, leute, online, bewertungen, im_pool}] (only books that at least 3 of them love)
    """
    if not ratings or not os.environ.get("HARDCOVER_TOKEN", "").strip():
        return []
    known_ids = set(hardcover_ids(books))
    pool = {(k.get("hc") or {}).get("id") for k in candidates}
    finds = {}
    for similar, person in most_similar(books, ratings):
        try:
            rows = (hardcover(FAVORITES, {"user": person}) or {}).get("user_books") or []
        except Exception as error:
            log(f"Leute wie du: Lieblinge nicht abrufbar ({error})")
            if not finds:
                return []
            continue
        for z in rows:
            hid = z.get("book_id")
            if not hid or hid in known_ids:
                continue
            book = z.get("book") or {}
            author = ((book.get("contributions") or [{}])[0].get("author") or {}).get("name", "")
            f = finds.setdefault(hid, {"title": book.get("title", "?"), "author": author, "people": 0, "weight": 0.0,
                                       "online": book.get("rating"), "ratings": book.get("ratings_count") or 0,
                                       "im_pool": hid in pool})
            f["people"] += 1
            f["weight"] += similar
        time.sleep(PAUSE)
    # very well-known books are loved by many, so: weight relative to popularity
    for f in finds.values():
        f["value"] = f["weight"] / (1 + np.log10(1 + f["ratings"]))
    items = sorted([f for f in finds.values() if f["people"] >= 3], key=lambda f: -f["value"])[:DISCOVER_LIST]
    return [{k: f[k] for k in ("title", "author", "people", "online", "ratings", "im_pool")} for f in items]
