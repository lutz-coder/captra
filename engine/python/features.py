"""Features: turn your books and the candidates into a table of numbers.

Every row is a book, every column a feature. The model learns your stars from it.
Everything here is deliberately simple, so every column can be understood.
"""

import math

import numpy as np
import pandas as pd

from people import similar_readers, for_candidates

AUTHOR_WEIGHT = 2.0   # this many "average books" count before an author gets an average of their own
NEIGHBORS = 15        # this many most similar books count in the content comparison
LATEST = 30          # "your recent average" = average of your last this many ratings
MIN_TAG = 5    # a tag only goes into the model if it appears in this many of your rated books


def read_date(book):
    """When you read the book, for the order in time. Without a date read "" (sorts first = read earlier).
Not the date added: books entered all at once would count as read on that day."""
    return book.get("date_read") or ""


def rated_books_table(inp):
    """Your read books with stars (did not finish = 1.5 stars) and book DNA, sorted by date."""
    books = [b for b in inp["books"] if b.get("stars") is not None and b.get("dna")]
    return sorted(books, key=read_date)


def tags_vocab(books, field="tags"):
    """Which tags (or themes) appear often enough to say something about your taste."""
    counter = {}
    for b in books:
        for tag in b["dna"].get(field) or []:
            counter[tag] = counter.get(tag, 0) + 1
    return sorted(tag for tag, n in counter.items() if n >= MIN_TAG)


def choices_vocab(books, field):
    """Values of era / narrator / original language that appear in at least MIN_TAG of your rated books."""
    counter = {}
    for b in books:
        value = b["dna"].get(field) or ""
        if value:
            counter[value] = counter.get(value, 0) + 1
    return sorted(v for v, n in counter.items() if n >= MIN_TAG)


def slug(text):
    """Theme name as part of a column name: "Exil und Migration" becomes exil_und_migration."""
    t = text.lower().replace("ä", "ae").replace("ö", "oe").replace("ü", "ue").replace("ß", "ss")
    return "".join(c if c.isalnum() else "_" for c in t).strip("_")


def second_round(books):
    """The vocabulary of the second DNA round for your books (themes.py): {themes, era, pov, lang}"""
    return {"themes": tags_vocab(books, "themes"), "era": choices_vocab(books, "era"),
            "pov": choices_vocab(books, "pov"), "lang": choices_vocab(books, "lang")}


def author_mean(books):
    """For every book: your average for this author, only from books you read BEFORE.

    That way the model knows nothing from the future in the look-back test. Few books are pulled towards the
    overall average (AUTHOR_WEIGHT): a single 5-star book does not make a favourite author yet.
    """
    total = float(np.mean([b["stars"] for b in books])) if books else 3.5
    so_far = {}   # Autor:in -> [Sterne]
    values = []
    for b in books:
        stars = so_far.get(b["author"], [])
        values.append(((sum(stars) + AUTHOR_WEIGHT * total) / (len(stars) + AUTHOR_WEIGHT), len(stars)))
        so_far.setdefault(b["author"], []).append(b["stars"])
    return values, so_far, total


def content_neighbors(books, content):
    """How did you like the books with the most similar content that you read BEFORE?

    For every book: the NEIGHBOURS most similar earlier books (by embedding, content.py), their stars minus
    your average back then, weighted by similarity. Positive = you like books of this kind more than usual.
    → (values per book, function for candidates)
    """
    vectors = [np.array(content[b["key"]]) if content and b.get("key") in content else None for b in books]
    normalized = [v / np.linalg.norm(v) if v is not None and np.linalg.norm(v) else None for v in vectors]
    stars = np.array([b["stars"] for b in books], dtype=float)

    def estimate(v, until):
        earlier = [j for j in range(until) if normalized[j] is not None]
        if v is None or len(earlier) < NEIGHBORS:
            return np.nan
        mean_value = stars[:until].mean()
        similar = np.array([float(v @ normalized[j]) for j in earlier])
        best = np.argsort(-similar)[:NEIGHBORS]
        weight = np.clip(similar[best], 0, None) ** 2
        if weight.sum() <= 0:
            return np.nan
        return float((weight * (stars[[earlier[k] for k in best]] - mean_value)).sum() / weight.sum())

    values = [estimate(normalized[i], i) for i in range(len(books))]

    def for_candidate(candidate):
        v = np.array(content[candidate["key"]]) if content and candidate.get("key") in content else None
        return estimate(v / np.linalg.norm(v) if v is not None and np.linalg.norm(v) else None, len(books))

    return values, for_candidate


def reading_year(text):
    """"2025-07-14" → 2025.5 (roughly), otherwise NaN"""
    try:
        return int(text[:4]) + (int(text[5:7]) - 1) / 12
    except (TypeError, ValueError):
        return np.nan


def period(books, today):
    """When you read it, and how strict you were back then (people rate more strictly over time).

    → (values per book [(year read, recent average)], values for candidates = today)
    """
    stars = [b["stars"] for b in books]
    values = []
    for i, b in enumerate(books):
        earlier = stars[max(0, i - LATEST):i]
        values.append((reading_year(read_date(b)), float(np.mean(earlier)) if len(earlier) >= 5 else np.nan))
    now = (reading_year(today), float(np.mean(stars[-LATEST:])) if len(stars) >= 5 else np.nan)
    return values, now


def row(book, axis_list, tags, author, more=None):
    """A book (own or candidate) as features. author = (average, count) for this author.
    more: vocabulary of the second DNA round (second_round); books without it get NaN there."""
    dna = book.get("dna") or {}
    values = {}
    axes = dna.get("axes") or []
    for i, name in enumerate(axis_list):
        values[f"dna_{name}"] = axes[i] if i < len(axes) and axes[i] is not None else np.nan
    own = set(dna.get("tags") or [])
    for tag in tags:
        values[f"tag_{tag}"] = 1.0 if tag in own else 0.0
    # second round: themes, when it is set, who tells it, original language (NaN = not asked yet)
    more = more or {}
    asked = bool(dna.get("themes") or dna.get("era") or dna.get("pov") or dna.get("lang"))
    for theme in more.get("themes", []):
        values[f"thema_{slug(theme)}"] = (1.0 if theme in (dna.get("themes") or []) else 0.0) if asked else np.nan
    for field in ("era", "pov", "lang"):
        for value in more.get(field, []):
            values[f"{field}_{slug(value)}"] = (1.0 if dna.get(field) == value else 0.0) if asked else np.nan
    hc = book.get("hc") or {}
    values["online_bewertung"] = hc.get("rating") if hc.get("rating") and hc.get("ratings", 0) >= 10 else np.nan
    values["online_anzahl_log"] = math.log10(1 + (hc.get("ratings") or 0))
    pages = book.get("pages") or 0
    values["seiten_log"] = math.log10(pages) if pages > 0 else np.nan
    year = book.get("year") or 0
    values["erschienen"] = year if year > 0 else np.nan
    values["hoerbuch"] = 1.0 if book.get("format") == "audio" else 0.0
    languages = book.get("languages") or ([book["language"]] if book.get("language") else [])
    values["englisch"] = 1.0 if "en" in languages and "de" not in languages else 0.0
    values["spaeterer_band"] = 1.0 if (book.get("series_number") or 0) > 1 else 0.0
    values["autor_schnitt"], values["autor_anzahl"] = author
    return values


def table(inp, content=None, people=None):
    """→ (features X, stars y, books, features of the candidates, candidates).

    content: {key: embedding}, people: {Hardcover id: [(short name, stars)]}.
    Counts for "Leute wie du" are in X.attrs["people"].
    """
    axis_list = inp["axes"]
    books = rated_books_table(inp)
    tags = tags_vocab(books)
    more = second_round(books)
    before_books, all_authors, total = author_mean(books)
    X = pd.DataFrame([row(b, axis_list, tags, before_books[i], more) for i, b in enumerate(books)])
    neighbors, neighbors_candidate = content_neighbors(books, content)
    X["inhalt_aehnliche"] = neighbors
    time_value, time_now = period(books, inp.get("today", ""))
    X["zeit_lesejahr"] = [z[0] for z in time_value]
    X["zeit_schnitt_zuletzt"] = [z[1] for z in time_value]
    readers, people_info = similar_readers(books, people)
    X["people_like_you"] = readers
    y = np.array([b["stars"] for b in books], dtype=float)
    # columns without any value (e.g. no Hardcover data yet) or the same everywhere say nothing: leave them out
    X = X[[c for c in X.columns if X[c].notna().any() and X[c].nunique(dropna=True) > 1]]
    X.attrs["people"] = people_info

    def candidate_author(name):
        stars = all_authors.get(name, [])
        return ((sum(stars) + AUTHOR_WEIGHT * total) / (len(stars) + AUTHOR_WEIGHT), len(stars))

    candidates = inp["candidates"]
    people_candidates = for_candidates(books, candidates, people)
    K = pd.DataFrame([{**row(k, axis_list, tags, candidate_author(k["author"]), more), "inhalt_aehnliche": neighbors_candidate(k),
                       "zeit_lesejahr": time_now[0], "zeit_schnitt_zuletzt": time_now[1],
                       "people_like_you": people_candidates.get(k["key"], np.nan)}
                      for k in candidates], columns=X.columns)
    return X, y, books, K, candidates
