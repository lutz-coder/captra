"""What can be suggested: the shelf of books you do not know yet, and the series checks (which volume
comes next, which series is still fresh, which titles are only series names)."""

import re
from datetime import date

import numpy as np

from features import read_date
from time_travel import LIKED, _sequel, _vector


def _stars(x):
    return f"{x:.1f}".replace(".", ",").replace(",0", "") + " ★"


def profile_name(profile):
    return str(profile or "").rsplit("-", 1)[0].capitalize()


# next volume only if you read the one before at most this many days ago …
SERIES_FRESH_DAYS = 365   # a series you have not continued for a year is not suggested any more
# … or the new volume came out recently (this year or last year)
SERIES_NEW_YEARS = 1


# ------------------------------------------------------------ Shelf: what can be suggested

AXES = 8   # book DNA with fewer axes (older format) cannot be compared


def clean_title(title):
    """Remove shop suffixes from pool titles, e.g.
"Der Seewolf. ( Ab 13 J.). (7089 627)." → "Der Seewolf". Brackets with digits (order numbers, age ranges,
"#1") and "(German Edition)" are dropped, as are dots and spaces at the end. If nothing is left: the original."""
    t = re.sub(r"\s*\([^()]*\d[^()]*\)", "", str(title or ""))
    t = re.sub(r"\s*\((German|English|Kindle)[^()]*\)", "", t, flags=re.I)
    t = re.sub(r"[\s.,;:]+$", "", t).strip()
    return t or str(title or "").strip()


def _entry(b, read_at=None, stars=None, content=None, source="", friend=None):
    dna = (b.get("dna") or {}).get("axes")
    if dna and len(dna) != AXES:
        dna = None
    hc = b.get("hc") or {}
    return {
        "key": b.get("key"), "work": b.get("work") or b.get("key"), "title": clean_title(b["title"]), "author": " ".join(str(b.get("author") or "").split()),
        "year": b.get("year") or 0, "pages": b.get("pages") or 0, "tags": (b.get("dna") or {}).get("tags") or [],
        "dna_v": np.asarray(dna, dtype=float) if dna and all(x is not None for x in dna) else None,
        "content": _vector((content or {}).get(b.get("key"))), "hc": hc,
        "online": hc.get("rating") if (hc.get("ratings") or 0) >= 10 else None, "count": hc.get("ratings") or 0,
        "series_name": b.get("series_name") or "", "series_number": b.get("series_number") or 0,
        "sequel": (b.get("series_number") or 0) > 1 or _sequel(b["title"]),
        "series_ok": b.get("series_ok", True), "classic": bool(b.get("classic")), "trending": bool(b.get("trending")),   # from a classics topic of the stock (server/works.js isClassicSource)
        "klassiker": bool(b.get("klassiker") or b.get("classic")) or "klassiker" in ((b.get("dna") or {}).get("tags") or []),
        # source: where the candidate comes from for the app ("tbr", "pool", "catalog"); origin: the stock topic
        # ("Vorrat: Klassiker 19. Jahrhundert", server/works.js). Before 4.8 both were "source" and origin was lost.
        "read_at": read_at, "stars": stars, "friend": friend, "source": b.get("source", ""), "origin": source or b.get("origin", ""),
        "titles": b.get("titles") or None,   # German and English title (the app shows the one of your language)
    }


def shelf(inp, content=None, friends=None):
    """→ (before: your read books with stars, candidates: what you do not know yet)"""
    before_books, known_ids, known_hc, known_volumes, known_titles = [], set(), set(), set(), set()
    for b in inp["books"]:
        if b.get("shelf") in ("read", "did-not-finish", "currently-reading"):
            known_ids.add(b.get("work") or b.get("key"))
            known_ids.add(b.get("key"))
            if b.get("series_name") and b.get("series_number"):
                known_volumes.add(_volume_key(b.get("series_name"), b.get("series_number")))
            known_titles |= _title_keys(b)
            # same Hardcover id = the same book (Hardcover can find a later volume for a series name)
            if (b.get("hc") or {}).get("id"):
                known_hc.add(b["hc"]["id"])
        if b.get("stars") is not None:   # also without a date read (read = "", counts as read earlier)
            before_books.append(_entry(b, read_at=read_date(b), stars=b["stars"], content=content))
    candidates, seen = [], {}   # seen: work → source of the candidate that is in
    is_series = series_entry_check(inp, friends)
    shelf.series_names = 0
    shelf.series_names_titles = []

    shelf.next_volumes = []   # the next volumes of your series (engine/next_volumes.mjs) that fell out here, and why
    # books of your friends that the app counts as one you read under another title or edition (python_input.mjs
    # known_elsewhere, the book page's check): never a suggestion, listed in the report
    elsewhere = set(inp.get("known_elsewhere") or [])
    shelf.other_title = []

    def dropped(e, why):
        if e.get("source") == "series":
            shelf.next_volumes.append({"title": e["title"], "why": why})

    def add(e):
        if e["key"] in elsewhere and not (e["key"] in known_ids or e["work"] in known_ids):
            shelf.other_title.append(e["title"])
            return dropped(e, "schon gelesen (anderer Titel)")
        if e["key"] in known_ids or e["work"] in known_ids:
            return dropped(e, "schon gelesen (gleiches Werk)")
        if e["work"] in seen:
            return dropped(e, "steht schon auf Will ich lesen" if seen[e["work"]] == "tbr" else "schon unter den Kandidaten")
        if e["dna_v"] is None:
            return dropped(e, "noch keine Buch-DNA")
        if e["hc"].get("id") and e["hc"]["id"] in known_hc:
            return dropped(e, "gleiche Hardcover-Nummer wie ein gelesenes Buch")
        # another edition of a book you read: the same volume of the same series (the Swedish "Alla vi barn i
        # Bullerbyn" when you read "Wir Kinder aus Bullerbü"), or the same German/English title by the same author
        if e["series_number"] and _volume_key(e["series_name"], e["series_number"]) in known_volumes:
            return dropped(e, "gleicher Band der Reihe schon gelesen")
        if _title_keys(e) & known_titles:
            return dropped(e, "schon gelesen (gleicher Titel)")
        # The name of a series is not a book ("Die Gilde der Schwarzen Magier").
        # Also with a volume number from 2 on: then Hardcover found a later volume for the series name
        if is_series(e):
            shelf.series_names += 1
            shelf.series_names_titles.append(e["title"])
            return dropped(e, "Titel ist ein Reihenname")
        seen[e["work"]] = e["source"]
        candidates.append(e)

    # your wish list first (the same work from the pool is then dropped)
    # then your Spotify audiobooks (only estimated, own row in the app), then pool and catalog
    for k in sorted(inp["candidates"], key=lambda k: 0 if k.get("source") == "tbr" else 1 if k.get("source") == "spotify" else 2):
        add(_entry(k, content=content, source=k.get("origin") or ""))
    # what your friends like (with their book DNA)
    for f in friends or []:
        for b in f["books"]:
            if b.get("stars") is not None and b["stars"] >= LIKED and b.get("shelf") == "read":
                e = _entry(b, content=content, friend={"who": profile_name(f.get("profile")), "stars": b["stars"]})
                already = next((k for k in candidates if k["work"] == e["work"]), None)
                if already is not None:   # several friends or already in the pool: add them
                    items = already.setdefault("friends", [])
                    # each person only once (read twice gave "A: 5 ★ · A: 5 ★"), the best rating counts
                    same = next((x for x in items if x["who"] == e["friend"]["who"]), None)
                    if same is None:
                        items.append(e["friend"])
                    else:
                        same["stars"] = max(same["stars"], e["friend"]["stars"])
                    continue
                e["friends"] = [e["friend"]]
                e["series_ok"] = not e["sequel"]
                add(e)
    for k in candidates:
        k.setdefault("friends", [k["friend"]] if k.get("friend") else [])
    return before_books, candidates


def _volume_key(series, number):
    return f"{_name(series)}|{float(number):g}"


def _title_keys(b):
    """Title without subtitle + author's last name, for the book's own title and its German/English titles"""
    last = (str(b.get("author") or "").split() or [""])[-1].lower()
    titles = [b.get("title")] + list((b.get("titles") or {}).values())
    keys = set()
    for t in titles:
        core = _name(re.split(r"\s*[:.–—(]\s*", clean_title(t or ""))[0]) if t else ""
        if len(core) >= 4 and last:
            keys.add(f"{core}|{last}")
    return keys


def _name(text):
    """Series or book name for comparing: lower case, only letters and digits, without "Die/Der/Das/The" in front"""
    t = re.sub(r"^(die|der|das|the)\s+", "", str(text or "").strip().lower())
    return "".join(c for c in t if c.isalnum())


GOODREADS_SERIES = re.compile(r"\(([^()]*?),?\s*#\s*[\d.]+\)\s*$")


def series_entry_check(inp, friends=None):
    """→ function(entry) → True if the entry is only the name of a series, not a book:
    - Hardcover says so (series_only, for all sources, friends' books too)
    - the title is a known series name and the entry has no volume number or one from 2 on
      (then Hardcover found a later volume for the series name)
    - the title is the name of a series you have already read a volume of, whatever the number
      ("Die Gilde der Schwarzen Magier" when you read "Die Rebellin (Die Gilde der Schwarzen Magier, #1)";
      Hardcover gives the series name volume 1, so the rule above let it through)"""
    series_list = series_names(inp, friends)
    read_series = series_names({"books": [b for b in inp["books"] if b.get("shelf") in ("read", "did-not-finish", "currently-reading")]})
    series_only = set(inp.get("series_only") or [])
    for f in friends or []:
        series_only |= set(f.get("series_only") or [])

    def check(e):
        name = _name(e["title"])
        if e["key"] in series_only or name in read_series:
            return True
        return (not e["series_number"] or e["series_number"] >= 2) and name in series_list
    return check


def series_names(inp, friends=None):
    """all known series names (AI lookup and Goodreads titles "… (Series, #3)"), only longer names"""
    names = set()
    all_items = list(inp["books"]) + list(inp.get("candidates") or [])
    for f in friends or []:
        all_items += list(f["books"])
    for b in all_items:
        for n in (b.get("series_name"), (GOODREADS_SERIES.search(str(b.get("title") or "")) or [None, None])[1]):
            if n and len(_name(n)) >= 6:
                names.add(_name(n))
    return names


def _days(of, until):
    try:
        return (date.fromisoformat(until[:10]) - date.fromisoformat(of[:10])).days
    except (TypeError, ValueError):
        return None


def series_fresh(e, before_date, today):
    """Next volume only if the one before was read in the last SERIES_FRESH_DAYS, or the new volume came out
recently. Old series left lying are not suggested any more."""
    days = _days(before_date["read_at"], today) if before_date and before_date.get("read_at") else None
    if days is not None and days <= SERIES_FRESH_DAYS:
        return True
    try:
        current_year = int(today[:4])
    except (TypeError, ValueError):
        return True
    return bool(e.get("year")) and e["year"] >= current_year - SERIES_NEW_YEARS


def _earlier_volumes(before_books):
    so_far = {}
    for v in before_books:
        if v["series_name"] and v["series_number"]:
            so_far.setdefault(v["series_name"].lower(), []).append(v)
    return so_far


def _previous_volume(e, so_far):
    read_at = [v for v in so_far.get(e["series_name"].lower(), []) if v["series_number"] < e["series_number"]] if e["series_name"] else []
    return max(read_at, key=lambda v: v["series_number"]) if read_at else None


def fresh_sequels(before_books, candidates, today):
    """Marks later volumes: e["vorband"] and e["reihe_frisch"]. Not fresh → not in the other lanes either."""
    so_far = _earlier_volumes(before_books)
    for e in candidates:
        if not e["sequel"]:
            continue
        e["vorband"] = _previous_volume(e, so_far)
        e["series_fresh"] = series_fresh(e, e["vorband"], today)
        if not e["series_fresh"]:
            e["series_ok"] = False
