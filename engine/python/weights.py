"""Measured weights for "close to your favourites" and for the classics, chosen per profile by the time-travel test.

Two questions, answered on your own history instead of by a guess:
  1. Favourites: does a 5-star book count more than a 4-star one (FIVE: 1, 1.5, 2 or 3 times), and do the books you
     had saved (Want to Read) count as favourites too (SAVED: not, half or fully)?
  2. Classics: how much does fame count against closeness to your favourites (FAME: 40, 60 or 80 %)?
  3. Order inside a lane: by the lane's own rule or by the star estimate (time_travel.py counts the liked books
     among the first shown of every lane both ways)?

How a variant is measured: at every cut-off date only the stars and saved books known on that day count. Books
already saved on that day are no suggestions (they stand on "Will ich lesen"), so a saved book cannot find itself.
Each variant picks its best WIDE; counted are the books you read later and liked.

How it is chosen without fooling yourself: the first half of the cut-off dates picks the best variant, the second
half checks it against today's (FIVE 1, SAVED 0, FAME 0.6, order by the lane's rule). Only if it finds at least MARGIN more
liked books there is it used (one book more was chance: 80 % fame won 2 to 1, then lost 1 to 1 the next run);
otherwise everything stays as it is.

Weight in "close to your favourites": a favourite with weight w counts as if it were scale·ln(w) closer in book DNA
(scale = the typical distance on that day). With all weights 1 this is exactly the unweighted rule.
"""

import numpy as np

from time_travel import FAVORITES, LIKED, MOST_SIMILAR, build_shelf, cutoffs, known_classic

WIDE = 100     # suggestions counted per variant: with the 30 of a lane, a half had only 0 to 2 hits to compare
MARGIN = 3     # a variant is used only if it finds at least this many more liked books in the check than today's
FIVE = (1.0, 1.5, 2.0, 3.0)
SAVED = (0.0, 0.5, 1.0)
FAME = (0.4, 0.6, 0.8)
TODAY = {"five": 1.0, "saved": 0.0, "fame": 0.6, "order": "lane"}



def favorite_weight(stars, five):
    """4 stars → 1, 5 stars → five, in between linear (quarter stars, favourites shelf bonus)"""
    return 1.0 + (five - 1.0) * min(1.0, max(0.0, stars - FAVORITES))


def close_to_favorites(before_books, shelf, five=1.0, saved=(), saved_weight=0.0):
    """Points per shelf book: average of the MOST_SIMILAR best (−distance + scale·ln(weight)) over your favourites
    and, with saved_weight > 0, your saved books. before_books: entries with dna_v and stars; saved: DNA vectors."""
    items = [(e["dna_v"], favorite_weight(e["stars"], five)) for e in before_books
             if e.get("dna_v") is not None and e["stars"] is not None and e["stars"] >= FAVORITES]
    if saved_weight > 0:
        items += [(np.asarray(v, dtype=float), saved_weight) for v in saved if v is not None]
    rows = [e["dna_v"] for e in shelf]
    if not items or not rows:
        return np.zeros(len(shelf))
    size = len(rows[0])
    items = [(v, w) for v, w in items if len(v) == size]
    ok = np.array([r is not None and len(r) == size for r in rows])
    if not items or not ok.any():
        return np.where(ok, 0.0, -np.inf)
    L = np.array([v for v, _ in items])
    bonus = np.log(np.array([w for _, w in items]))
    S = np.array([r if good else np.zeros(size) for r, good in zip(rows, ok)])
    D = np.sqrt(np.maximum(0, (L ** 2).sum(1)[:, None] + (S ** 2).sum(1)[None, :] - 2 * L @ S.T))   # favourites × shelf
    scale = float(np.median(D[:, ok])) or 1.0
    points = -D + scale * bonus[:, None]
    k = min(MOST_SIMILAR, len(items))
    top = -np.sort(-points, axis=0)[:k].mean(axis=0)
    return np.where(ok, top, -np.inf)


def _hits(points, liked):
    valid = np.isfinite(points)
    k = int(min(WIDE, valid.sum()))
    best = np.argsort(-np.where(valid, points, -np.inf), kind="stable")[:k]
    return int(liked[best].sum())


def saved_on(e, day):
    """Saved on that day and not read by then (Goodreads "date added" of a book you read later or still want to)"""
    return bool(e.get("added")) and e["added"] <= day and not (e["read_at"] and e["read_at"] <= day)


def measure(shelf_all, days):
    """→ {"favorites": {variant: [hits per cut-off]}, "fame": {weight: [hits per cut-off]}}"""
    favorites = {(f, s): [] for f in FIVE for s in SAVED}
    fames = {w: [] for w in FAME}
    for day in days:
        before_books = [e for e in shelf_all if e["read_at"] and e["read_at"] <= day]
        saved = [e["dna_v"] for e in shelf_all if saved_on(e, day)]
        shelf = [e for e in shelf_all if not (e["read_at"] and e["read_at"] <= day) and not saved_on(e, day)]
        liked = np.array([bool(e["read_at"]) and e["stars"] is not None and e["stars"] >= LIKED for e in shelf])
        for f, s in favorites:
            favorites[(f, s)].append(_hits(close_to_favorites(before_books, shelf, f, saved, s), liked))
        close = close_to_favorites(before_books, shelf)
        for w in FAME:
            fames[w].append(_hits(known_classic(before_books, shelf, None, similar=close, fame_weight=w), liked))
    return {"favorites": favorites, "fame": fames}


def choose(hits, today):
    """hits: {variant: [per cut-off]} → (chosen, first-half table, second-half hits of chosen and of today, used)
    First half picks (ties keep today's), second half checks: used only if at least MARGIN better than today's."""
    some = next(iter(hits.values()))
    half = len(some) // 2
    if half < 1 or len(some) - half < 1:
        return None
    first = {v: sum(h[:half]) for v, h in hits.items()}
    second = {v: sum(h[half:]) for v, h in hits.items()}
    best = max(first, key=lambda v: (first[v], v == today))
    return {"chosen": best, "first": first[best], "today_first": first[today],
            "second": second[best], "today_second": second[today], "used": best != today and second[best] >= second[today] + MARGIN}


def weights(inp, content=None, order=None):
    """→ {"five", "saved", "fame", "order": values to use, "check": what the test found} (today's values when not
    better). order: the time-travel test's liked books among the first shown of the lanes ({"lane": [...], "tie": [...],
    "estimate": [...]}): the star estimate sorts (fully or among near-equal books) only where it wins by MARGIN"""
    out = dict(TODAY)
    shelf_all = build_shelf(inp, content)
    days = cutoffs(shelf_all)
    if not days:
        return {**out, "check": None}
    hits = measure(shelf_all, days)
    fav = choose(hits["favorites"], (TODAY["five"], TODAY["saved"]))
    fam = choose(hits["fame"], TODAY["fame"])
    sort = choose(order, TODAY["order"]) if order and order.get("lane") else None
    if fav and fav["used"]:
        out["five"], out["saved"] = fav["chosen"]
    if fam and fam["used"]:
        out["fame"] = fam["chosen"]
    if sort and sort["used"]:
        out["order"] = sort["chosen"]
    as_json = lambda c, keys: c and {**{k: c[k] for k in ("first", "today_first", "second", "today_second", "used")},
                                     **dict(zip(keys, c["chosen"] if isinstance(c["chosen"], tuple) else (c["chosen"],)))}
    return {**out, "check": {"favorites": as_json(fav, ("five", "saved")), "fame": as_json(fam, ("fame",)),
                             "order": as_json(sort, ("order",)), "cutoffs": len(days)}}
