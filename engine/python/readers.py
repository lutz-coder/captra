"""goodbooks-10k in the lanes: "Leser:innen mochten auch" (lanes.py) and its time-travel test (time_travel.py).

The input (engine/python_input.mjs "goodbooks", from server/goodbooks.js) names for each of your books found in the
data set its key there ("as") and the books its readers liked most often too ("near": [[key, score], …]).
Here only the books you read before a day count, so the time-travel test does not peek into the future.
"""

LIKED = 4        # 4 or 5 stars = liked (as server/goodbooks.js)
BECAUSE = 3      # name at most this many of your books as the reason


def liked_by_readers(goodbooks, before_books):
    """Your liked books → {key in the data set: {score, because: [your titles, best first]}}. Your other books stay in:
the time-travel test counts them as hits when you read them after the day (the lanes only get unknown books anyway)."""
    goodbooks = goodbooks or {}
    out = {}
    for b in before_books:
        found = goodbooks.get(b.get("key"))
        if not found or not b.get("stars") or b["stars"] < LIKED:
            continue
        weight = b["stars"] - LIKED + 1   # 4 ★ → 1, 5 ★ → 2 (a favourite with 4.25 counts a little more)
        for key, score in found.get("near") or []:
            entry = out.setdefault(key, {"score": 0.0, "because": []})
            entry["score"] += weight * score
            entry["because"].append((weight * score, b["title"]))
    for entry in out.values():
        entry["because"] = [t for _, t in sorted(entry["because"], key=lambda x: -x[0])[:BECAUSE]]
    return out


def match(e, liked, goodbooks):
    """The entry of a book (candidate or one of yours read later) in liked_by_readers, or None"""
    own = (goodbooks or {}).get(e.get("key"))
    if own:
        return liked.get(own.get("as"))
    return liked.get(e.get("key")) or liked.get(e.get("work"))
