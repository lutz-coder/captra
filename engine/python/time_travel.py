"""Time travel test: which method suggests the books you really read afterwards?

Checking how much you like a book you already picked is one thing. This is about picking itself:

  1. The engine pretends today is an earlier day (STICHTAGE points in time) and knows only your books until then.
  2. The shelf: all books you had not read on that day (your later ones, your unread ones, the pool).
     Only books with book DNA. Books without an online rating stay: only the online methods skip them
     (many German or small-press books have no ratings at Hardcover, which kept whole profiles out).
  3. Each method picks VORSCHLAEGE books from the shelf.
  4. Counted: how many of them did you read afterwards, how many did you like (4 or 5 stars)?
  For comparison: what chance would manage on average.

Note: you find books elsewhere too, so there are few hits. It is enough to compare the methods.
"""

import numpy as np
from sklearn.impute import SimpleImputer
from sklearn.linear_model import Ridge
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import StandardScaler

from features import read_date
from readers import liked_by_readers, match

CUTOFFS = 6          # so viele Zeitpunkte
SUGGESTIONS = 30       # this many suggestions per method and point in time
MIN_BEFORE = 60        # only from this many books read before the cut-off date
LIKED = 4
FAVORITES = 4          # from this many stars a book counts as a favourite (for "similar to your favourites")
MOST_SIMILAR = 5        # similarity = average of the this many most similar favourites
PEOPLE = 100            # this many most similar readers


def _vector(v):
    if v is None:
        return None
    v = np.asarray(v, dtype=float)
    n = np.linalg.norm(v)
    return v / n if n else None


def _sequel(title):
    """"(Series, #3)", "Band 2", "Teil 2" → later volume"""
    import re
    hits = re.search(r"#\s*(\d+)|\b(?:band|teil|book|volume)\s+(\d+)", str(title or "").lower())
    return bool(hits) and int(hits.group(1) or hits.group(2)) > 1


# read without a read date = "read earlier", counts as known at every cut-off date
EARLIER = "0000-00-00"

def build_shelf(inp, content):
    """All books (yours and the pool) with what the methods need."""
    content = content or {}
    entries = []
    for b in inp["books"]:
        read_at = b.get("shelf") in ("read", "did-not-finish") and b.get("stars") is not None
        entries.append({"key": b.get("key"), "title": b["title"], "author": b.get("author", ""), "year": b.get("year") or 0,
                          "tags": (b.get("dna") or {}).get("tags") or [], "sequel": (b.get("series_number") or 0) > 1 or _sequel(b["title"]),
                          "dna": (b.get("dna") or {}).get("axes"), "hc": b.get("hc") or {},
                          "pages": b.get("pages") or 0, "read_at": (read_date(b) or EARLIER) if read_at else None,
                          "stars": b.get("stars") if read_at else None, "work": b.get("work") or b.get("key"),
                          "added": b.get("date_added") or None,   # Goodreads "date added": saved since (weights.py)
                          "klassiker": "klassiker" in ((b.get("dna") or {}).get("tags") or [])})
    own = {e["key"] for e in entries}
    for k in inp["candidates"]:
        if k.get("key") in own:
            continue
        entries.append({"key": k.get("key"), "title": k["title"], "author": k.get("author", ""), "year": k.get("year") or 0,
                          "tags": (k.get("dna") or {}).get("tags") or [], "sequel": _sequel(k["title"]),
                          "dna": (k.get("dna") or {}).get("axes"), "hc": k.get("hc") or {},
                          "pages": k.get("pages") or 0, "read_at": None, "stars": None, "work": k.get("work") or k.get("key"),
                          "klassiker": bool(k.get("klassiker") or k.get("classic")) or "klassiker" in ((k.get("dna") or {}).get("tags") or [])})
    for e in entries:
        e["content"] = _vector(content.get(e["key"]))
        e["dna_v"] = np.asarray(e["dna"], dtype=float) if e["dna"] and all(x is not None for x in e["dna"]) else None
        e["online"] = e["hc"].get("rating") if (e["hc"].get("ratings") or 0) >= 10 else None
        e["count"] = e["hc"].get("ratings") or 0
    # only books with book DNA: most methods compare it
    return [e for e in entries if e["dna_v"] is not None]


NEEDED = MIN_BEFORE + 20   # read books with a read date and book DNA, so that every cut-off has enough after it


def dated(shelf):
    return sorted(e["read_at"] for e in shelf if e["read_at"] and e["read_at"] > EARLIER)


def cutoffs(shelf):
    payload = dated(shelf)
    if len(payload) < NEEDED:
        return []
    shares = np.linspace(max(0.4, MIN_BEFORE / len(payload)), 0.9, CUTOFFS)
    return sorted({payload[int(a * (len(payload) - 1))] for a in shares})


# ------------------------------------------------------------ methods: (before, shelf, ratings) → points per book

def popular(before_books, shelf, _):
    """What many like: online rating, pulled towards the middle with few ratings."""
    return np.array([(e["online"] * e["count"] + 3.9 * 200) / (e["count"] + 200) if e["online"] is not None else np.nan
                     for e in shelf])


def online(before_books, shelf, _):
    return np.array([e["online"] if e["online"] is not None else np.nan for e in shelf])


def _similar_to_favorites(before_books, shelf, field):
    favorites = [e[field] for e in before_books if e[field] is not None and e["stars"] >= FAVORITES]
    if not favorites:
        return np.zeros(len(shelf))
    L = np.array(favorites)
    points = []
    for e in shelf:
        if e[field] is None:
            points.append(-np.inf)
            continue
        if field == "dna_v":
            similar = -np.linalg.norm(L - e[field], axis=1)   # small distance = similar
        else:
            similar = L @ e[field]
        points.append(float(np.sort(similar)[-MOST_SIMILAR:].mean()))
    return np.array(points)


def dna_similar(before_books, shelf, _):
    """Close to the book DNA of your favourites."""
    return _similar_to_favorites(before_books, shelf, "dna_v")


def content_similar(before_books, shelf, _):
    """Similar in content to your favourites (fingerprints)."""
    return _similar_to_favorites(before_books, shelf, "content")


def estimation(before_books, shelf, _):
    """The star estimate (online rating, popularity, book DNA, pages), learned until the cut-off date."""
    def row(e):
        return [e["online"] if e["online"] is not None else np.nan, np.log10(1 + e["count"]), np.log10(e["pages"]) if e["pages"] else np.nan, *e["dna_v"]]
    model = make_pipeline(SimpleImputer(strategy="median", keep_empty_features=True), StandardScaler(), Ridge(alpha=30))
    model.fit(np.array([row(e) for e in before_books]), np.array([e["stars"] for e in before_books]))
    return model.predict(np.array([row(e) for e in shelf]))


def people_like_you(before_books, shelf, ratings):
    """What people like who rated your books until the cut-off date like you did."""
    if not ratings:
        return None
    your = {e["hc"].get("id"): e["stars"] for e in before_books if e["hc"].get("id") in ratings}
    if len(your) < 10:
        return None
    my_mean = float(np.mean(list(your.values())))
    people_count = {}
    for hid, s in your.items():
        for person, r in ratings[hid]:
            people_count.setdefault(person, []).append((s - my_mean, r))
    similar = []
    for person, pairs in people_count.items():
        if len(pairs) < 3:
            continue
        a = np.array([p[0] for p in pairs])
        b = np.array([p[1] for p in pairs])
        b = b - b.mean()
        norm = np.linalg.norm(a) * np.linalg.norm(b)
        if norm:
            similar.append((float(a @ b / norm) * len(pairs) / (len(pairs) + 5), person))
    best = {p: s for s, p in sorted([x for x in similar if x[0] > 0], reverse=True)[:PEOPLE]}
    if not best:
        return None
    points = []
    for e in shelf:
        total_sum = 0.0
        for person, r in ratings.get(e["hc"].get("id")) or []:
            if person in best:
                total_sum += best[person] * (r - 3)   # did they like it (above 3 stars) or not?
        points.append(total_sum)
    return np.array(points)


def _author(name):
    return " ".join(str(name or "").lower().replace(".", " ").split())


def favorite_authors(before_books, shelf, _):
    """More by authors you like (your average for them, pulled a little towards the middle)."""
    total = float(np.mean([e["stars"] for e in before_books]))
    stars = {}
    for e in before_books:
        stars.setdefault(_author(e["author"]), []).append(e["stars"])
    points = []
    for e in shelf:
        s = stars.get(_author(e["author"]))
        points.append((sum(s) + 2 * total) / (len(s) + 2) if s else np.nan)   # unknown author: no suggestion
    return np.array(points)


def author_sequels(before_books, shelf, _):
    """Only the later volumes by authors you like (continue a series)."""
    p = favorite_authors(before_books, shelf, None)
    return np.array([w if e["sequel"] else np.nan for w, e in zip(p, shelf)])


def authors_new(before_books, shelf, _):
    """Other books (no later volumes) by authors you like."""
    p = favorite_authors(before_books, shelf, None)
    return np.array([np.nan if e["sequel"] else w for w, e in zip(p, shelf)])


GENRES = 5   # so viele Lieblingsgenres


def favorite_genres(before_books, shelf, _):
    """Books from your most read genres (tags) of the last year, the most similar among them."""
    last = sorted(before_books, key=lambda e: e["read_at"])[-60:]
    number_value = {}
    for e in last:
        for t in e["tags"]:
            number_value[t] = number_value.get(t, 0) + 1
    favorites = set(sorted(number_value, key=lambda t: -number_value[t])[:GENRES])
    if not favorites:
        return None
    similar = _rank(dna_similar(before_books, shelf, None))
    return np.array([len(favorites & set(e["tags"])) + a if favorites & set(e["tags"]) else np.nan for e, a in zip(shelf, similar)])


def friend_profiles(before_books, shelf, _, friends=None, day=None):
    """What your friends (other profiles) read until the cut-off date and rated with 4 or 5 stars."""
    if not friends:
        return None
    good = {}
    for f in friends:
        for b in f["books"]:
            if b.get("stars") is not None and b["stars"] >= LIKED and read_date(b) and (day is None or read_date(b) <= day):
                good[b.get("key")] = max(good.get(b.get("key"), 0), b["stars"])
    if not good:
        return None
    return np.array([good.get(e["key"], np.nan) for e in shelf])


def readers_liked(before_books, shelf, _, goodbooks=None):
    """goodbooks-10k: what the readers of the books you liked until the cut-off date liked too (engine/python/readers.py)"""
    if not goodbooks:
        return None
    liked = liked_by_readers(goodbooks, before_books)
    if not liked:
        return None
    return np.array([(match(e, liked, goodbooks) or {}).get("score", np.nan) for e in shelf])


NEW_YEARS = 2   # "newly published" = at most this many years before the cut-off date


def newly_published(before_books, shelf, _, day=None):
    """Newly published (up to 2 years before the cut-off date), the ones most similar to your favourites among them."""
    year = int((day or "0000")[:4])
    similar = _similar_to_favorites(before_books, shelf, "dna_v")
    return np.array([a if e["year"] and year - NEW_YEARS <= e["year"] <= year else np.nan for a, e in zip(similar, shelf)])


def fame(e):
    """How well known a book is: Hardcover ratings or readers (whichever is larger), on a log scale"""
    hc = e.get("hc") or {}
    return float(np.log1p(max(hc.get("ratings") or 0, hc.get("readers") or 0)))


def _ranks_among(values, mask):
    """Rank 0 (lowest) … 1 (highest) among the books in mask, nan for the others"""
    idx = np.flatnonzero(mask)
    out = np.full(len(values), np.nan)
    if len(idx):
        out[idx] = _rank(np.asarray(values, dtype=float)[idx])
    return out


FAME_WEIGHT = 0.6   # "books one should have read": how well known counts more than how close to your favourites


def known_classic(before_books, shelf, _, similar=None, fame_weight=FAME_WEIGHT):
    """Classics everybody knows first (otherwise many unknown ones came first), among them the ones that fit you:
    rank of fame 60 %, rank of similarity to your favourites 40 %. Only books tagged or listed as classics.
    similar / fame_weight: the measured weighting of a profile (weights.py), otherwise the unweighted rule."""
    mask = np.array([bool(e.get("klassiker")) for e in shelf])
    if similar is None:
        similar = _similar_to_favorites(before_books, shelf, "dna_v")
    known = _ranks_among([fame(e) for e in shelf], mask)
    close = _ranks_among(similar, mask)
    return fame_weight * known + (1 - fame_weight) * close


TREND_BONUS = 0.3   # read a lot right now (Hardcover / Open Library trending, "Neu und gelobt")


def popular_new(before_books, shelf, _, day=None, trending=None):
    """Newly published (up to 2 years), the ones many read first, then the ones close to your favourites (50/50).
    trending: set of keys that are read a lot right now; only known today, so the time-travel test leaves it out."""
    year = int((day or "0000")[:4])
    mask = np.array([bool(e["year"]) and year - NEW_YEARS <= e["year"] <= year for e in shelf])
    similar = _similar_to_favorites(before_books, shelf, "dna_v")
    p = 0.5 * _ranks_among([fame(e) for e in shelf], mask) + 0.5 * _ranks_among(similar, mask)
    if trending:
        p = p + np.array([TREND_BONUS if e["key"] in trending else 0 for e in shelf])
    return p


PHASE = 3   # this many last books make up "your phase right now" (you stay with it for a while)


def phase(before_books, shelf, _):
    """Close to your last 3 books (book DNA). Idea from the pattern test: people read in phases
    (momentum on all axes), not "light after heavy"."""
    last = [e["dna_v"] for e in sorted(before_books, key=lambda e: e["read_at"]) if e["dna_v"] is not None][-PHASE:]
    if len(last) < PHASE:
        return None
    # close to ONE of the last books instead of their middle. The middle of three different books
    # (e.g. fantasy, a novella, non-fiction) matches none of them well.
    return np.array([-min(np.linalg.norm(e["dna_v"] - v) for v in last) if e["dna_v"] is not None else -np.inf for e in shelf])


def classic(before_books, shelf, _):
    """Classics (tag "klassiker" or from a classics topic of the stock) that resemble your favourites."""
    similar = _similar_to_favorites(before_books, shelf, "dna_v")
    return np.array([a if e.get("klassiker") else np.nan for a, e in zip(similar, shelf)])


PRESELECTION = 100   # "similar first, then estimate": this many most similar ones make the shortlist


def similar_then_estimate(before_books, shelf, ratings):
    """First the 100 books most similar to your favourites (book DNA and content), among them the ones
    with the best star estimate. Similarity finds what you read; the estimate finds what you like."""
    similar = _rank(dna_similar(before_books, shelf, None))
    if any(e["content"] is not None for e in shelf):
        similar = similar + _rank(content_similar(before_books, shelf, None))
    narrower = set(np.argsort(-similar, kind="stable")[:PRESELECTION])
    stars = estimation(before_books, shelf, None)
    return np.array([stars[i] if i in narrower else np.nan for i in range(len(shelf))])


METHODS = {
    "Beliebt (viele gute Bewertungen)": popular,
    "Online-Bewertung": online,
    "Sterne-Schätzung (Online + Buch-DNA)": estimation,
    "Buch-DNA nah an deinen Lieblingen": dna_similar,
    "Inhalt ähnlich zu deinen Lieblingen": content_similar,
    "Leute wie du": people_like_you,
    "Mehr von Autor:innen, die du magst": favorite_authors,
    "Neu erschienen, passend zu dir": newly_published,
    "Erst ähnlich, dann Schätzung": similar_then_estimate,
    "Autor:innen, die du magst: Reihe weiterlesen": author_sequels,
    "Autor:innen, die du magst: andere Bücher": authors_new,
    "Deine Lieblingsgenres": favorite_genres,
    "Freund:innen lieben": friend_profiles,
    "Leser:innen mochten auch": readers_liked,
    "Wie deine letzten Bücher (Phase)": phase,
    "Klassiker, passend zu dir": classic,
    # well-known first: otherwise too many unknown classics, and new books that are not the ones read a lot right now
    "Klassiker, bekannt und passend": known_classic,
    "Neu erschienen, beliebt und passend": popular_new,
}


MIX = ["Online-Bewertung", "Sterne-Schätzung (Online + Buch-DNA)", "Buch-DNA nah an deinen Lieblingen",
            "Inhalt ähnlich zu deinen Lieblingen", "Leute wie du"]


def _rank(values):
    """Points → rank from 0 (bad) to 1 (good), for the mix."""
    order = np.argsort(np.argsort(values, kind="stable"), kind="stable")
    return order / max(1, len(values) - 1)


# Methods that can only judge books with a content fingerprint. Fingerprints exist for all your own books but
# only for part of the pool, so books you read later are overrepresented among the ones these methods can see.
# Their chance is therefore counted among the books they can judge, not the whole shelf.
OWN_CHANCE = {"Inhalt ähnlich zu deinen Lieblingen"}


def skipped(inp, shelf_all):
    """Why the test cannot run yet → {"skipped": {read, dated, with_dna, needed}}"""
    read = [b for b in inp["books"] if b.get("shelf") in ("read", "did-not-finish") and b.get("stars") is not None]
    return {"skipped": {"read": len(read), "dated": sum(1 for b in read if read_date(b)),
                         "with_dna": len(dated(shelf_all)), "needed": NEEDED}}


def time_travel(inp, content=None, ratings=None, friends=None):
    """→ {stichtage: [...], methoden: [{name, gelesen, gefallen, zufall_gelesen, zufall_gefallen, zeitpunkte}], regal}"""
    shelf_all = build_shelf(inp, content)
    days = cutoffs(shelf_all)
    if not days:
        return skipped(inp, shelf_all)
    with_content = sum(1 for e in shelf_all if e["content"] is not None) / len(shelf_all)
    sums = {}
    order = {"lane": [], "tie": [], "estimate": []}   # liked books among the first SHOWN of the lanes (_first_shown)
    for cut, day in enumerate(days):
        before_books = [e for e in shelf_all if e["read_at"] and e["read_at"] <= day]
        shelf = [e for e in shelf_all if not (e["read_at"] and e["read_at"] <= day)]
        after = np.array([bool(e["read_at"]) for e in shelf])
        liked = np.array([bool(e["read_at"]) and e["stars"] >= LIKED for e in shelf])
        n = min(SUGGESTIONS, len(shelf))
        points = {}
        for name, method in METHODS.items():
            if name.startswith("Inhalt") and with_content < 0.6:
                continue   # too few fingerprints yet
            if method is newly_published or method is popular_new:
                p = method(before_books, shelf, ratings, day=day)
            elif method is friend_profiles:
                p = method(before_books, shelf, ratings, friends=friends, day=day)
            elif method is readers_liked:
                p = method(before_books, shelf, ratings, goodbooks=inp.get("goodbooks"))
            else:
                p = method(before_books, shelf, ratings)
            if p is not None and np.isfinite(p).sum() >= 5:
                points[name] = p
        reason = [n for n in points if n in MIX]
        if len(reason) >= 3:
            points["Mischung aus allen"] = sum(_rank(np.nan_to_num(points[n], nan=-1e9)) for n in reason)
        for name, hits in _first_shown(before_books, shelf, points, liked).items():
            order[name].append(hits)
        rng = sums.setdefault("Zufall (zum Vergleich)", {"read_at": 0.0, "liked": 0.0, "suggestions": 0, "zeitpunkte": 0, "cuts": []})
        rng["read_at"] += after.mean() * n
        rng["liked"] += liked.mean() * n
        rng["suggestions"] += n
        rng["zeitpunkte"] += 1
        for name, p in points.items():
            valid = np.isfinite(p)
            k = int(min(n, valid.sum()))   # some lanes find fewer than 30 (e.g. newly published)
            best = np.argsort(-np.where(valid, p, -np.inf), kind="stable")[:k]
            s = sums.setdefault(name, {"read_at": 0.0, "liked": 0.0, "suggestions": 0, "zeitpunkte": 0, "chance": 0.0, "cuts": []})
            chance = liked[valid].mean() if valid.any() else 0.0
            s["chance"] += chance * k
            # per cut-off: liked hits and what chance would have found with as many suggestions (lane_mix.py)
            s["cuts"].append([cut, int(liked[best].sum()),
                              round(float((chance if name in OWN_CHANCE else liked.mean()) * k), 4)])
            s["read_at"] += after[best].sum()
            s["liked"] += liked[best].sum()
            s["suggestions"] += k
            s["zeitpunkte"] += 1
    methods = [{"name": name, "read_at": s["read_at"] / s["suggestions"], "liked": s["liked"] / s["suggestions"],
                 "zeitpunkte": s["zeitpunkte"], "suggestions": s["suggestions"], "cuts": s["cuts"],
                 **({"chance": s["chance"] / s["suggestions"]} if name in OWN_CHANCE else {})}
               for name, s in sums.items() if s["suggestions"]]
    methods.sort(key=lambda m: -factor(m, methods))
    return {"cutoffs": days, "suggestions": SUGGESTIONS, "shelf": len(shelf_all), "methods": methods,
            "with_content": round(with_content, 2), "order": order}


SHOWN = 6   # the books of a lane you see first without scrolling
# the methods that are lanes in the app (lanes.py), for the order inside a lane
LANE_METHODS = ("Buch-DNA nah an deinen Lieblingen", "Inhalt ähnlich zu deinen Lieblingen", "Autor:innen, die du magst: andere Bücher",
                "Freund:innen lieben", "Leser:innen mochten auch", "Wie deine letzten Bücher (Phase)",
                "Klassiker, bekannt und passend", "Neu erschienen, beliebt und passend")


TIE_STEPS = 20   # near-equal for the lane rule: the same of 20 steps between its best and its last suggestion


def tie_order(points, stars):
    """Positions in the lane's order, where the star estimate only decides among near-equal books (the same of
    TIE_STEPS steps between the best and the worst point). points, stars: one value per book."""
    p = np.asarray(points, dtype=float)
    lo, hi = float(p.min()), float(p.max())
    level = np.zeros(len(p)) if hi <= lo else np.minimum(np.floor((hi - p) / (hi - lo) * TIE_STEPS), TIE_STEPS - 1)
    return sorted(range(len(p)), key=lambda i: (level[i], -stars[i], i))


def _first_shown(before_books, shelf, points, liked):
    """Liked books among the first SHOWN of every lane: a lane picks its SUGGESTIONS by its own rule, the app then
    shows them in the lane's order ("lane"), in that order with the star estimate deciding only among near-equal
    books ("tie"), or sorted by the star estimate ("estimate"; lanes.py). → {variant: hits}"""
    from reasons import estimator   # reasons imports this module
    estimate = estimator(before_books)
    out = {"lane": 0, "tie": 0, "estimate": 0}
    for name in LANE_METHODS:
        p = points.get(name)
        if p is None:
            continue
        valid = np.isfinite(p)
        best = np.argsort(-np.where(valid, p, -np.inf), kind="stable")[:int(min(SUGGESTIONS, valid.sum()))]
        if len(best) <= SHOWN:
            continue   # all are shown either way
        stars = {i: estimate(shelf[i]) for i in best}
        by_estimate = sorted(best, key=lambda i: -stars[i])
        by_tie = [best[j] for j in tie_order(p[best], [stars[i] for i in best])]
        out["lane"] += int(liked[best[:SHOWN]].sum())
        out["tie"] += int(liked[by_tie[:SHOWN]].sum())
        out["estimate"] += int(liked[by_estimate[:SHOWN]].sum())
    return out


def factor(m, methods):
    """How much more often than chance a method found books you liked (None = no chance to compare)."""
    rng = next((x["liked"] for x in methods if x["name"].startswith("Zufall")), None)
    base = m.get("chance", rng)
    if m["name"].startswith("Zufall"):
        return 1.0
    return m["liked"] / base if base else (float("inf") if m["liked"] else 0.0)


def friends_list(inp, friends, count=15):
    """What your friends rated with 4 or 5 stars and you do not know yet.

        → [{title, author, sterne, wer}] (wer = profile name without id)
    """
    # by work, not by spelling: "Man's Search for Meaning" and "... trotzdem Ja zum Leben sagen" are one book
    known_ids = {b.get("key") for b in inp["books"]} | {b.get("work") for b in inp["books"] if b.get("work")}
    finds = {}
    for f in friends or []:
        name = str(f.get("profile", "")).rsplit("-", 1)[0].capitalize()
        for b in f["books"]:
            work = b.get("work") or b.get("key")
            if b.get("stars") is None or b["stars"] < LIKED or b.get("key") in known_ids or work in known_ids:
                continue
            e = finds.setdefault(work, {"title": b["title"], "author": b.get("author", ""), "stars": 0, "who": [], "read_date": ""})
            e["stars"] = max(e["stars"], b["stars"])
            if name not in e["who"]:
                e["who"].append(name)
            e["read_date"] = max(e["read_date"], read_date(b))
    items = sorted(finds.values(), key=lambda e: (-len(e["who"]), -e["stars"], e["read_date"] and -int(e["read_date"][:4]) or 0))
    return [{k: e[k] for k in ("title", "author", "stars", "who")} for e in items[:count]]
