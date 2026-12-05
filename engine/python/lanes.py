"""Lanes to new books: the suggestions as several rows, each with a reason of its own.

The tests showed: the star estimate hardly finds which books you read next. Lanes that pick the way you do
yourself are good at it (friends, classics, favourite authors …):

    continue a series 3.3× · friends love 2.6× · favourite authors 2.0× · close book DNA 1.9×
    new releases 1.8× · close content 1.7× (this much more often than chance a book you then liked)

So per profile:
  1. Every lane picks its books (the same computations as in the time-travel test, time_travel.py) from
     everything you do not know yet: your wish list, pool, catalog and what your friends like.
     Books you know in another language are dropped (same work).
  2. Within a lane the star estimate sorts ("online + your deviation", the best in the test).
  3. Your buttons count: "Nicht für mich" pushes similar books down, "Gemerkt" lifts similar ones a little,
     "Später" keeps a book out of the lanes for 30 days, saved ones are already under "Gemerkt".
  4. The order of the lanes comes from tonight's time-travel test: what works better for you comes first.
  5. Every book stands in only one lane (the best), with a reason that fits THIS profile.
Result in D1 (table rec_lanes, one entry per profile).
"""

import json
import re
import time
from datetime import date

import numpy as np

from features import read_date
from time_travel import (LIKED, FAVORITES, _similar_to_favorites, _author, _sequel, _rank, _vector,
                       authors_new, classic, newly_published, phase)

PER_LANE = 15          # this many books per lane
SELECTION = 30          # this many are picked by a lane before the estimate sorts them
PER_LANE_MORE = 60     # this many per lane for "Mehr" (a page of its own in the app, loading more and more)
LATER_DAYS = 30     # "Später": do not show for this long
BUTTON_NEAR = 1.5       # book DNA distance below which a book is "similar" to a book you pressed a button on
# next volume only if you read the one before at most this many days ago …
SERIES_FRESH_DAYS = 183
# … or the new volume came out recently (this year or last year)
SERIES_NEW_YEARS = 1

# (id, name, explanation, name in the time-travel test)
LANES = [
    ("series", "Reihe weiterlesen", "Der nächste Band von Reihen, deren Band davor dir gefallen hat.",
     "Autor:innen, die du magst: Reihe weiterlesen"),
    ("friends", "Freund:innen lieben", "Was deine Freund:innen mit 4 oder 5 Sternen bewertet haben.", "Freund:innen lieben"),
    ("authors", "Mehr von Autor:innen, die du magst", "Andere Bücher von Autor:innen, die dir gefallen.",
     "Autor:innen, die du magst: andere Bücher"),
    ("similar", "Passt zu dir", "Nah an deinen Lieblingsbüchern (Buch-DNA und Inhalt).", "Buch-DNA nah an deinen Lieblingen"),
    ("phase", "Passt zu deiner Phase gerade", "Wie deine letzten Bücher: Du bleibst gern eine Weile bei einer Art Buch.",
     "Wie deine letzten Bücher (Phase)"),
    ("new", "Neu erschienen", "Aus den letzten zwei Jahren, passend zu dir.", "Neu erschienen, passend zu dir"),
    ("klassiker", "Klassiker für dich", "Bücher, die man gelesen haben sollte, passend zu deinen Lieblingen.",
     "Klassiker, passend zu dir"),
]


OPENLIBRARY_SOURCE = "Vorrat: Gerade gefragt (Open Library)"   # like OPENLIBRARY_SOURCE in server/works.js

SPREAD = ["series", "friends", "authors", "new", "klassiker", "phase", "similar"]   # who picks books first


def _stars(x):
    return f"{x:.1f}".replace(".", ",").replace(",0", "") + " ★"


def profile_name(profile):
    return str(profile or "").rsplit("-", 1)[0].capitalize()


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
        "key": b.get("key"), "work": b.get("work") or b.get("key"), "title": clean_title(b["title"]), "author": b.get("author", ""),
        "year": b.get("year") or 0, "pages": b.get("pages") or 0, "tags": (b.get("dna") or {}).get("tags") or [],
        "dna_v": np.asarray(dna, dtype=float) if dna and all(x is not None for x in dna) else None,
        "content": _vector((content or {}).get(b.get("key"))), "hc": hc,
        "online": hc.get("rating") if (hc.get("ratings") or 0) >= 10 else None, "count": hc.get("ratings") or 0,
        "series_name": b.get("series_name") or "", "series_number": b.get("series_number") or 0,
        "sequel": (b.get("series_number") or 0) > 1 or _sequel(b["title"]),
        "series_ok": b.get("series_ok", True), "klassiker": bool(b.get("klassiker")) or "klassiker" in ((b.get("dna") or {}).get("tags") or []),
        "read_at": read_at, "stars": stars, "source": source, "friend": friend, "source": b.get("source", ""),
    }


def shelf(inp, content=None, friends=None):
    """→ (before: your read books with stars, candidates: what you do not know yet)"""
    before_books, known_ids, known_hc = [], set(), set()
    for b in inp["books"]:
        if b.get("shelf") in ("read", "did-not-finish", "currently-reading"):
            known_ids.add(b.get("work") or b.get("key"))
            known_ids.add(b.get("key"))
            # same Hardcover id = the same book (Hardcover can find a later volume for a series name)
            if (b.get("hc") or {}).get("id"):
                known_hc.add(b["hc"]["id"])
        if b.get("stars") is not None:   # also without a date read (read = "", counts as read earlier)
            before_books.append(_entry(b, read_at=read_date(b), stars=b["stars"], content=content))
    candidates, seen = [], set()
    is_series = series_entry_check(inp, friends)
    shelf.series_names = 0
    shelf.series_names_titles = []

    def add(e):
        if e["key"] in known_ids or e["work"] in known_ids or e["work"] in seen or e["dna_v"] is None:
            return
        if e["hc"].get("id") and e["hc"]["id"] in known_hc:
            return
        # The name of a series is not a book ("Die Gilde der Schwarzen Magier").
        # Also with a volume number from 2 on: then Hardcover found a later volume for the series name
        if is_series(e):
            shelf.series_names += 1
            shelf.series_names_titles.append(e["title"])
            return
        seen.add(e["work"])
        candidates.append(e)

    # your wish list first (the same work from the pool is then dropped)
    for k in sorted(inp["candidates"], key=lambda k: k.get("source") != "tbr"):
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


# ------------------------------------------------------------ Estimate and buttons

def estimator(before_books):
    """"Online + your deviation": online rating plus how far you deviate from it on average (newer books count
more, people rate more strictly over time). Without an online rating: your average."""
    mit = sorted([e for e in before_books if e["online"] is not None], key=lambda e: e["read_at"])[-100:]
    last = [e["stars"] for e in sorted(before_books, key=lambda e: e["read_at"])[-50:]]
    mean_value = float(np.mean(last)) if last else 3.8
    if mit:
        weight = np.linspace(0.5, 1.5, len(mit))
        dev = float(np.average([e["stars"] - e["online"] for e in mit], weights=weight))
    else:
        dev = 0.0
    return lambda e: float(np.clip(e["online"] + dev, 1, 5)) if e["online"] is not None else mean_value


def buttons(inp, today):
    """→ (keys not shown, DNA "Nicht für mich", DNA "Gemerkt")"""
    lane, never, saved = set(), [], []
    for f in inp.get("feedback") or []:
        match_kind = f.get("match_kind")
        if match_kind in ("never", "saved"):
            lane.add(f.get("key"))
        if match_kind == "later":
            try:
                if (date.fromisoformat(today) - date.fromisoformat(f.get("day") or today)).days < LATER_DAYS:
                    lane.add(f.get("key"))
            except ValueError:
                lane.add(f.get("key"))
        if f.get("dna") and len(f["dna"]) == AXES:
            (never if match_kind == "never" else saved if match_kind == "saved" else []).append(np.asarray(f["dna"], dtype=float))
    return lane, never, saved


def button_effect(e, never, saved):
    """Star nudge from your buttons: −0.5 close to "Nicht für mich", +0.2 close to "Gemerkt"."""
    if e["dna_v"] is None:
        return 0.0
    near = lambda items: any(len(v) == len(e["dna_v"]) and np.linalg.norm(v - e["dna_v"]) <= BUTTON_NEAR for v in items)
    return (-0.5 if near(never) else 0.0) + (0.2 if near(saved) else 0.0)


# ------------------------------------------------------------ Reasons (always from YOUR books)

def _next_favorites(before_books, e, count=2):
    favorites = [v for v in before_books if v["dna_v"] is not None and v["stars"] >= FAVORITES and len(v["dna_v"]) == len(e["dna_v"])]
    if not favorites or e["dna_v"] is None:
        return []
    gap = [np.linalg.norm(v["dna_v"] - e["dna_v"]) if e["content"] is None or v["content"] is None
               else np.linalg.norm(v["dna_v"] - e["dna_v"]) * (1.5 - float(v["content"] @ e["content"])) for v in favorites]
    return [favorites[i] for i in np.argsort(gap)[:count]]


def _how(items):
    return " und ".join(f"„{v['title'].split(' (')[0]}“" for v in items)


def author_info(before_books):
    info = {}
    for v in before_books:
        info.setdefault(_author(v["author"]), []).append(v)
    return info


def reason(lane, e, before_books, authors, last):
    if lane == "series":
        before_date = e.get("vorband")
        if before_date:
            return f"Band {e['series_number']:g}: „{before_date['title'].split(' (')[0]}“ hat dir {_stars(before_date['stars'])} gefallen"
        a = authors.get(_author(e["author"])) or []
        return f"Fortsetzung, von {e['author']} hast du {len(a)} gelesen (Schnitt {_stars(np.mean([v['stars'] for v in a]))})" if a else "Fortsetzung"
    if lane == "friends":
        fr = e.get("friends") or []
        return " · ".join(f"{f['who']}: {_stars(f['stars'])}" for f in fr[:3])
    if lane == "authors":
        a = authors.get(_author(e["author"])) or []
        return f"von {e['author']}: {len(a)} gelesen, Schnitt {_stars(np.mean([v['stars'] for v in a]))}" if a else ""
    if lane == "phase":
        if not last or e["dna_v"] is None:
            return ""
        near = min(last, key=lambda v: np.linalg.norm(v["dna_v"] - e["dna_v"]))
        return f"wie {_how([near])}, das du zuletzt gelesen hast"
    near = _next_favorites(before_books, e)
    if lane == "new":
        asked = "gerade gefragt · " if e["source"] == OPENLIBRARY_SOURCE else ""   # Open Library trending (server/works.js)
        return asked + f"erschienen {e['year']}" + (f", ähnlich wie {_how(near[:1])}" if near else "")
    if lane == "klassiker":
        topic = e["source"][len("Vorrat: "):] if e["source"].startswith("Vorrat: ") else ""
        return (f"{topic}, " if topic else "Klassiker, ") + (f"ähnlich wie {_how(near[:1])}" if near else "")
    return f"ähnlich wie {_how(near)}" if near else ""


# ------------------------------------------------------------ The lanes

def series_continue(before_books, shelf_):
    """Later volumes whose previous volume you read and liked (series name from the AI lookup),
otherwise later volumes by authors you like."""
    so_far = _earlier_volumes(before_books)
    authors = author_info(before_books)
    points = []
    for e in shelf_:
        e["vorband"] = None
        if not e["sequel"] or not e.get("series_fresh", True):   # not for old series
            points.append(np.nan)
            continue
        before_date = _previous_volume(e, so_far)
        if before_date:
            e["vorband"] = before_date
            # only if exactly the volume before was read and liked
            points.append(before_date["stars"] + 1 if before_date["series_number"] >= e["series_number"] - 1 and before_date["stars"] >= LIKED else np.nan)
            continue
        a = authors.get(_author(e["author"]))
        mean_value = np.mean([v["stars"] for v in a]) if a else 0
        points.append(mean_value if a and mean_value >= LIKED and e["series_ok"] else np.nan)
    return np.array(points)


def friends_love(before_books, shelf_):
    return np.array([max(f["stars"] for f in e["friends"]) + 0.3 * len(e["friends"]) if e.get("friends") else np.nan for e in shelf_])


def fits_you(before_books, shelf_):
    if not any(v["stars"] >= FAVORITES for v in before_books):
        return None
    p = _rank(_similar_to_favorites(before_books, shelf_, "dna_v"))
    if any(e["content"] is not None for e in shelf_):
        mit = np.array([e["content"] is not None for e in shelf_])
        i = _rank(_similar_to_favorites(before_books, shelf_, "content"))
        p = np.where(mit, (p + i) / 2, p)
    return p


def _calculation(lane, before_books, shelf_, today):
    if lane == "series":
        return series_continue(before_books, shelf_)
    if lane == "friends":
        return friends_love(before_books, shelf_)
    if not before_books:
        return None
    if lane == "authors":   # only authors you like on average (not all you know)
        p = authors_new(before_books, shelf_, None)
        return np.where(np.nan_to_num(p, nan=0) >= LIKED - 0.25, p, np.nan)
    if lane == "similar":
        return fits_you(before_books, shelf_)
    if lane == "phase":
        return phase(before_books, shelf_, None)
    if lane == "new":
        return newly_published(before_books, shelf_, None, day=today)
    if lane == "klassiker":   # tag "klassiker" only for books at least 10 years old
        year = int(today[:4])
        p = classic(before_books, shelf_, None)
        return np.array([w if e["source"].startswith("Vorrat: ") or (e["year"] and e["year"] <= year - 10) else np.nan for w, e in zip(p, shelf_)])
    return None


def factors(time_travel):
    """Time-travel result → {name: "liked this much more often than chance"}"""
    if not time_travel or not time_travel.get("methods"):
        return {}
    rng = next((m["liked"] for m in time_travel["methods"] if m["name"].startswith("Zufall")), None)
    if not rng:
        return {}
    return {m["name"]: m["liked"] / rng for m in time_travel["methods"]}


def _core(e):
    """Title without subtitle, only letters and digits, with last name (to spot duplicate books)"""
    t = re.split(r"\s*[:.–—]\s", str(e["title"] or ""))[0].lower()
    return "kern:" + "".join(c for c in t if c.isalnum()) + "|" + _author(e["author"])


def lanes(inp, content=None, friends=None, time_travel=None):
    """→ {wege: [{id, name, erklaerung, faktor, buecher: [{key, title, author, year, grund, sterne, quelle}]}], knoepfe}"""
    global AXES
    AXES = len(inp.get("axes") or []) or AXES
    today = inp.get("today") or date.today().isoformat()
    before_books, candidates = shelf(inp, content, friends)
    series_names_off = shelf.series_names
    series_names_titles = sorted(set(shelf.series_names_titles))
    fresh_sequels(before_books, candidates, today)
    lane_keys, never, saved = buttons(inp, today)
    # what is on your wish list is shown by the app at the top, not again in the lanes
    candidates = [e for e in candidates if e["key"] not in lane_keys and e["source"] != "tbr"]
    estimate = estimator(before_books)
    authors = author_info(before_books)
    last = [v for v in sorted(before_books, key=lambda v: v["read_at"]) if v["dna_v"] is not None][-3:]
    fac = factors(time_travel)
    calculations = []
    for lane, name, explanation, test_name in LANES:
        if lane != "series":   # later volumes only in the lane "Reihe weiterlesen"
            shelf_ = [e for e in candidates if not e["sequel"] or e["series_ok"]]
        else:
            shelf_ = candidates
        p = _calculation(lane, before_books, shelf_, today)
        if p is None or not np.isfinite(p).any():
            continue
        calculations.append((fac.get(test_name), lane, name, explanation, shelf_, p))
    # Distribute: the special lanes first (otherwise "Passt zu dir" takes all their books), then the general ones
    calculations.sort(key=lambda r: SPREAD.index(r[1]))
    used, result, rest = set(), [], []
    for factor, lane, name, explanation, shelf_, p in calculations:
        valid = [i for i in np.argsort(-np.where(np.isfinite(p), p, -np.inf), kind="stable") if np.isfinite(p[i])]
        rest.append((lane, shelf_, valid))
        # also by title without subtitle + last name: otherwise a book stood in two lanes, with and without subtitle
        selection = [shelf_[i] for i in valid if shelf_[i]["work"] not in used and _core(shelf_[i]) not in used][:SELECTION]
        for e in selection:
            e["_stars"] = estimate(e) + button_effect(e, never, saved)
        selection.sort(key=lambda e: -e["_stars"])
        books, author_count = [], {}
        entry = lambda e: {"key": e["key"], "work": e["work"], "title": e["title"], "author": e["author"], "year": e["year"] or None,
                             "reason": reason(lane, e, before_books, authors, last), "stars": round(e["_stars"], 2),
                             "source": "Freund:in" if e.get("friend") and not e["source"] else (e["source"] or e["source"]),
                             # for the app (filter by tag, cover, pages, online rating)
                             "tags": list(e["tags"])[:12], "pages": e["pages"] or None, "online": e["online"],
                             "image": (e["hc"].get("image") or "") if isinstance(e["hc"], dict) else "",
                             "isbn": (e["hc"].get("isbn") or "") if isinstance(e["hc"], dict) else "",
                             "series_name": e["series_name"], "series_number": e["series_number"] or None}
        for e in selection:
            a = _author(e["author"])
            if lane not in ("series", "authors") and author_count.get(a, 0) >= 1:
                continue   # otherwise one author per lane (except for series and favourite authors)
            if author_count.get(a, 0) >= 3:
                continue
            author_count[a] = author_count.get(a, 0) + 1
            used.add(e["work"])
            used.add(_core(e))
            books.append(entry(e))
            if len(books) >= PER_LANE:
                break
        if books:
            result.append({"id": lane, "name": name, "explanation": explanation,
                             "factor": round(factor, 2) if factor is not None else None, "books": books, "_entry": entry})
    # "Mehr": every lane gets more books (up to PER_LANE_MORE), in its own order. The first PER_LANE of each lane stay
    # different, after that a book may also stand in a second lane.
    for lane, shelf_, valid in rest:
        w = next((x for x in result if x["id"] == lane), None)
        if w is None:
            continue
        inside = {b["work"] for b in w["books"]} | {_core(b) for b in w["books"]}
        more, author_count = [], {}
        for b in w["books"]:
            author_count[_author(b["author"])] = author_count.get(_author(b["author"]), 0) + 1
        for i in valid:
            if len(w["books"]) + len(more) >= PER_LANE_MORE:
                break
            e = shelf_[i]
            if e["work"] in inside or _core(e) in inside:
                continue
            a = _author(e["author"])
            if author_count.get(a, 0) >= (3 if lane in ("series", "authors") else 1):
                continue
            author_count[a] = author_count.get(a, 0) + 1
            inside.add(e["work"])
            inside.add(_core(e))
            e["_stars"] = estimate(e) + button_effect(e, never, saved)
            more.append(w["_entry"](e))
        w["more"] = more
    for w in result:
        w.pop("_entry", None)
    # Display: measured lanes by their factor, unmeasured ones after them (in fixed order)
    order = [w[0] for w in LANES]
    result.sort(key=lambda w: (-(w["factor"] if w["factor"] is not None else 0), order.index(w["id"])))
    return {"lanes": result, "candidates": len(candidates),
            "buttons": {"aus": len(lane_keys), "nicht_fuer_mich": len(never), "saved": len(saved)},
            "series_names": series_names_off,   # this many entries were only the name of a series
            "series_names_titles": series_names_titles,   # which ones (for the report)
            # Python computes everything the app shows (JavaScript only displays)
            "stack": stack(inp, content, before_books, estimate, authors, last),
            "fits": fit_check(inp, content, before_books),
            "profile": reading_profile(before_books)}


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
            "image": hc.get("image") or "", "isbn": hc.get("isbn") or "", **more}


def _stack_reason(e, before_books, authors):
    a = authors.get(_author(e["author"])) or []
    if a:
        return f"von {e['author']}: {len(a)} gelesen, Schnitt {_stars(np.mean([v['stars'] for v in a]))}"
    near = _next_favorites(before_books, e) if e["dna_v"] is not None else []
    if near:
        return f"ähnlich wie {_how(near)}"
    return f"online {_stars(e['online'])}" if e["online"] else ""


def stack(inp, content, before_books, estimate, authors, last):
    """Your wish list and "Gemerkt", sorted by the star estimate: "Jetzt lesen" at the top, plus the books clearly
below your average (you would probably not like them any more today). No percentages, with a reason."""
    never = {f.get("key") for f in inp.get("feedback") or [] if f.get("match_kind") == "never"}
    is_series = series_entry_check(inp)
    items = []
    for k in inp["candidates"]:
        if k["key"] in never or not (k.get("source") == "tbr" or k.get("saved")):
            continue
        e = _entry(k, content=content, source=k.get("origin") or "")
        if is_series(e):   # only the name of a series (see series_entry_check), not on the wish list either
            continue
        items.append(_book_from(e, estimate(e), _stack_reason(e, before_books, authors), saved=bool(k.get("saved")),
                               wishlist=k.get("source") == "tbr", sequel=bool(e["sequel"] and not e["series_ok"])))
    items.sort(key=lambda b: -b["stars"])
    last50 = sorted(before_books, key=lambda v: v["read_at"])[-50:]
    mean_value = float(np.mean([v["stars"] for v in last50])) if last50 else 3.8
    now = [b for b in items if not b["sequel"]][:STACK_NOW]
    rather_not = [b for b in items if b["stars"] <= mean_value - STACK_RATHER_NOT][-STACK_NOW:]
    return {"all_items": items, "now": [b["key"] for b in now], "rather_not": [b["key"] for b in rather_not], "mean_value": round(mean_value, 2)}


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


# ------------------------------------------------------------ Save and report

def save(d1, profile, payload):
    if d1("CREATE TABLE IF NOT EXISTS rec_lanes (profile TEXT PRIMARY KEY, computed INTEGER NOT NULL, data TEXT NOT NULL)") is None:
        return False
    d1("INSERT OR REPLACE INTO rec_lanes (profile, computed, data) VALUES (?, ?, ?)",
       [profile, int(time.time() * 1000), json.dumps(payload, ensure_ascii=False)])
    return True


def report(w, show_items=5):
    if not w:
        return []
    if w.get("error"):
        return [f"**Wege:** Fehler: {w['error']}", ""]
    z = ["#### Deine Wege zu neuen Büchern (so zeigt sie die App)", "",
         f"Aus {w['candidates']} Büchern, die du noch nicht kennst. Reihenfolge der Wege: wie gut sie im Zeitreise-Test bei dir treffen. "
         f"Knöpfe: {w['buttons']['aus']} Bücher ausgeblendet, {w['buttons']['nicht_fuer_mich']}× „Nicht für mich“ und "
         f"{w['buttons']['saved']}× „Gemerkt“ fließen in die Sortierung ein."
         + (f" {w['series_names']} Einträge waren nur der Name einer Reihe und fallen weg"
            + (f" ({', '.join(w['series_names_titles'][:10])})" if w.get("series_names_titles") else "") + "." if w.get("series_names") else ""), ""]
    for lane in w["lanes"]:
        f = f" · {lane['factor']:.1f}× besser als Zufall".replace(".", ",") if lane.get("factor") else " · noch nicht gemessen"
        z.append(f"**{lane['name']}** ({len(lane['books'])} Bücher{f})")
        for b in lane["books"][:show_items]:
            sp = " · gratis auf Spotify" if (b.get("spotify") or {}).get("link") else ""
            z.append(f"- {b['title']} – {b['author']}: {b['reason']}{sp}")
        z.append("")
    st = w.get("stack") or {}
    if st.get("all_items"):
        names = {b["key"]: b["title"] for b in st["all_items"]}
        z.append(f"**Wunschliste und Gemerkt** ({len(st['all_items'])} Bücher): jetzt lesen: " + ", ".join(names[k] for k in st["now"]))
        z.append("")
    pa = [b for b in w.get("fits") or [] if b.get("finished")]
    if pa:
        z.append(f"**Passt das zu dir?** Bei {sum(1 for b in pa if b['correct'])} von {len(pa)} zuletzt beendeten Büchern lag die Schätzung "
                 f"höchstens einen halben Stern daneben.")
        z.append("")
    return z
