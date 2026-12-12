"""Wish list ("Jetzt lesen" / "lieber nicht"), "Passt das zu dir?" and the reading profile."""

import numpy as np

from time_travel import LIKED, _author
from candidates import _stars, _entry, series_entry_check
from reasons import estimator, _next_favorites, _how, author_info


# ------------------------------------------------------------ Wish list, "Passt das zu dir?", reading profile

STACK_NOW = 8        # this many under "Jetzt lesen"
STACK_RATHER_NOT = 0.4  # this many stars below your average: "you would probably not like it any more today"
FIT_FINISHED = 6       # this many recently finished books in "Passt das zu dir?"
FIT_CORRECT = 0.5     # this close (stars) an estimate counts as right
PROFILE_MIN = 6          # this many books a tag or a period needs in the reading profile
PROFILE_SHOW = 6


def _book_from(e, stars, reason_, **more):
    hc = e["hc"] if isinstance(e["hc"], dict) else {}
    return {"key": e["key"], "title": e["title"], "author": e["author"], "year": e["year"] or None, "pages": e["pages"] or None,
            "stars": round(float(stars), 2), "reason": reason_, "online": e["online"], "tags": list(e["tags"])[:12],
            "image": hc.get("image") or "", "isbn": hc.get("isbn") or "", "titles": e.get("titles"), **more}


def _stack_reason(e, before_books, authors):
    a = authors.get(_author(e["author"])) or []
    if a:
        return f"von {e['author']}: {len(a)} gelesen, Schnitt {_stars(np.mean([v['stars'] for v in a]))}"
    near = _next_favorites(before_books, e) if e["dna_v"] is not None else []
    if near:
        return f"ähnlich wie {_how(near)}"
    return f"online {_stars(e['online'])}" if e["online"] else ""


# Groups of the wish list, by the reason a book fits you (the same reasons as the lanes). A long list in one row hid
# books; in groups each one stays short. A book goes into the first group that applies.
STACK_GROUPS = [
    ("series", "Reihe weiterlesen"),
    ("friends", "Freund:innen lieben"),
    ("authors", "Mehr von Autor:innen, die du magst"),
    ("new", "Neu erschienen"),
    ("klassiker", "Klassiker"),
    ("similar", "Passt zu dir"),
    ("rest", "Weitere"),
]
NEW_YEARS = 2   # "Neu erschienen": from this many years back


def stack_group(e, authors, stars, mean_value, current_year):
    """The reason group of a wish list book (STACK_GROUPS)."""
    before = e.get("vorband")
    if e["sequel"] and before and before["stars"] >= LIKED:
        return "series"
    if any(f["stars"] >= LIKED for f in e.get("friends") or []):
        return "friends"
    a = authors.get(_author(e["author"])) or []
    if a and np.mean([v["stars"] for v in a]) >= LIKED:
        return "authors"
    if e["year"] and current_year and e["year"] >= current_year - NEW_YEARS + 1:
        return "new"
    if e["klassiker"]:
        return "klassiker"
    return "similar" if stars >= mean_value else "rest"


def stack_groups(items, lane_order=()):
    """→ [{id, name, keys}] in the order of your lanes (how well they hit for you), groups without a lane after
them, "Weitere" last. Empty groups are left out."""
    order = list(lane_order) + [g for g, _ in STACK_GROUPS if g not in lane_order and g != "rest"] + ["rest"]
    names = dict(STACK_GROUPS)
    out = []
    for gid in order:
        keys = [b["key"] for b in items if b.get("group") == gid]
        if keys and gid in names:
            out.append({"id": gid, "name": names[gid], "keys": keys})
    return out


def stack(inp, content, before_books, estimate, authors, last, shelf_entries=None, lane_order=(), today=""):
    """Your wish list and "Gemerkt", sorted by the star estimate: "Jetzt lesen" at the top, plus the books clearly
below your average (you would probably not like them any more today). No percentages, with a reason.
shelf_entries: {work: entry} from candidates.shelf (with friends and the volume before), for the groups."""
    never = {f.get("key") for f in inp.get("feedback") or [] if f.get("match_kind") == "never"}
    is_series = series_entry_check(inp)
    items = []
    works = set()   # one entry per work: "Das Lied des Achill" and "Der Gesang des Achilles" are the same book
    for k in inp["candidates"]:
        if k["key"] in never or not (k.get("source") == "tbr" or k.get("saved")):
            continue
        e = _entry(k, content=content, source=k.get("origin") or "")
        if is_series(e):   # only the name of a series (see series_entry_check), not on the wish list either
            continue
        if e["work"] in works:
            continue
        works.add(e["work"])
        full = (shelf_entries or {}).get(e["work"]) or e
        book = _book_from(e, estimate(e), _stack_reason(e, before_books, authors), saved=bool(k.get("saved")),
                          wishlist=k.get("source") == "tbr", sequel=bool(e["sequel"] and not e["series_ok"]))
        book["_entry"] = full
        items.append(book)
    items.sort(key=lambda b: -b["stars"])
    last50 = sorted(before_books, key=lambda v: v["read_at"])[-50:]
    mean_value = float(np.mean([v["stars"] for v in last50])) if last50 else 3.8
    try:
        current_year = int(str(today)[:4])
    except ValueError:
        current_year = 0
    for b in items:
        b["group"] = stack_group(b.pop("_entry"), authors, b["stars"], mean_value, current_year)
    now = [b for b in items if not b["sequel"]][:STACK_NOW]
    rather_not = [b for b in items if b["stars"] <= mean_value - STACK_RATHER_NOT][-STACK_NOW:]
    return {"all_items": items, "now": [b["key"] for b in now], "rather_not": [b["key"] for b in rather_not], "mean_value": round(mean_value, 2),
            "groups": stack_groups(items, lane_order)}


def fit_check(inp, content, before_books):
    """What you are reading and finished recently: estimated with the books BEFORE (without your stars for them),
with your stars next to the finished ones."""
    aus = []
    for b in inp["books"]:
        if b.get("shelf") != "currently-reading":
            continue
        e = _entry(b, content=content)
        s = estimator(before_books)(e)
        aus.append(_book_from(e, s, _stack_reason(e, before_books, author_info(before_books)), id=b.get("id"), finished=False))
    finished = sorted([v for v in before_books if v["read_at"]], key=lambda v: v["read_at"])[-FIT_FINISHED:]
    for v in reversed(finished):
        before = [x for x in before_books if x["read_at"] < v["read_at"]]
        s = estimator(before)(v)
        source = next((b for b in inp["books"] if b.get("key") == v["key"]), {})
        aus.append(_book_from(v, s, _stack_reason(v, before, author_info(before)), id=source.get("id"), finished=True,
                             read_at=v["read_at"], your=v["stars"], correct=abs(s - v["stars"]) <= FIT_CORRECT))
    return aus


def reading_profile(before_books):
    """What you tend to like: tags and publication periods where your stars are above or below your average
(simply counted, from PROFILE_MIN books on). Newer books count like older ones."""
    if len(before_books) < 15:
        return None
    mean_value = float(np.mean([v["stars"] for v in before_books]))
    word_list = {}
    for v in before_books:
        for t in set(v["tags"]):
            word_list.setdefault(t, []).append(v["stars"])
    entries = [{"word": t, "plus": round(float(np.mean(s)) - mean_value, 2), "books": len(s)} for t, s in word_list.items() if len(s) >= PROFILE_MIN]
    likes = sorted([x for x in entries if x["plus"] >= 0.1], key=lambda x: -x["plus"])[:PROFILE_SHOW]
    fewer = sorted([x for x in entries if x["plus"] <= -0.1], key=lambda x: x["plus"])[:PROFILE_SHOW]
    times = [("vor 1900", 0, 1899), ("1900–1949", 1900, 1949), ("1950–1989", 1950, 1989), ("1990–2009", 1990, 2009),
              ("2010–2019", 2010, 2019), ("ab 2020", 2020, 9999)]
    eras = []
    for name, of, until in times:
        s = [v["stars"] for v in before_books if v["year"] and of <= v["year"] <= until]
        if len(s) >= 3:
            eras.append({"time_value": name, "plus": round(float(np.mean(s)) - mean_value, 2), "books": len(s)})
    years = {}
    for v in before_books:
        years.setdefault(v["read_at"][:4], []).append(v["stars"])
    return {"mean_value": round(mean_value, 2), "books": len(before_books), "likes": likes, "fewer": fewer, "eras": eras,
            "years": [{"year": j, "mean_value": round(float(np.mean(s)), 2), "books": len(s)} for j, s in sorted(years.items()) if j]}
