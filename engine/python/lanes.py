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
  3. Your buttons count: "Nicht für mich" pushes similar books down, "Will ich lesen" lifts similar ones a little,
     "Später" keeps a book out of the lanes for 30 days, saved ones are already on "Will ich lesen".
  4. The order of the lanes comes from tonight's time-travel test: what works better for you comes first.
  5. Every book stands in only one lane (the best), with a reason that fits THIS profile.
Result in D1 (table rec_lanes, one entry per profile).

The pieces: candidates.py (what can be suggested), reasons.py (estimate, buttons, reasons),
wishlist.py (wish list, "Passt das zu dir?", reading profile).
"""

import json
import re
import time
from datetime import date

import numpy as np

from time_travel import LIKED, FAVORITES, factor, _similar_to_favorites, _author, _rank, authors_new, known_classic, popular_new, phase, tie_order
from candidates import AXES, _earlier_volumes, _entry, _name, _previous_volume, _stars, clean_title, fresh_sequels, series_entry_check, series_fresh, series_names, shelf  # noqa: F401 (also used from here)
from weights import TODAY, close_to_favorites
from reasons import estimator, buttons, button_effect, author_info, reason
from wishlist import stack, fit_check, reading_profile
from readers import liked_by_readers, match

PER_LANE = 15          # this many books per lane
SELECTION = 30          # this many are picked by a lane before the estimate sorts them
PER_LANE_MORE = 60     # this many per lane for "Mehr" (a page of its own in the app, loading more and more)
# (id, name, explanation, name in the time-travel test)
LANES = [
    ("series", "Reihe weiterlesen", "Der nächste Band deiner Reihen, die dir bisher gefallen haben (im Schnitt ab 3,5 ★) und die du im letzten Jahr gelesen hast.",
     "Autor:innen, die du magst: Reihe weiterlesen"),
    ("friends", "Freund:innen lieben", "Was deine Freund:innen mit 4 oder 5 Sternen bewertet haben.", "Freund:innen lieben"),
    ("authors", "Mehr von Autor:innen, die du magst", "Andere Bücher von Autor:innen, die dir gefallen.",
     "Autor:innen, die du magst: andere Bücher"),
    ("readers", "Leser:innen mochten auch", "Was die Leser:innen deiner Lieblingsbücher auch mochten (6 Millionen Bewertungen, goodbooks-10k).",
     "Leser:innen mochten auch"),
    ("similar", "Passt zu dir", "Nah an deinen Lieblingsbüchern (Buch-DNA und Inhalt).", "Buch-DNA nah an deinen Lieblingen"),
    ("phase", "Passt zu deiner Phase gerade", "Wie deine letzten Bücher: Du bleibst gern eine Weile bei einer Art Buch.",
     "Wie deine letzten Bücher (Phase)"),
    ("new", "Neu erschienen", "Aus den letzten zwei Jahren: was gerade viel gelesen wird, passend zu dir.",
     "Neu erschienen, beliebt und passend"),
    ("klassiker", "Klassiker für dich", "Bücher, die man gelesen haben sollte: die bekannten zuerst, passend zu deinen Lieblingen.",
     "Klassiker, bekannt und passend"),
]


SPREAD = ["series", "friends", "authors", "readers", "new", "klassiker", "phase", "similar"]   # who picks books first


# ------------------------------------------------------------ The lanes

CLASSIC_YEARS = 20   # "Klassiker für dich": first edition at least this many years ago (year unknown: only listed classics)
SERIES_MEAN = 3.5   # "Reihe weiterlesen": average of all volumes you read and rated in the series, from this on
SERIES_BAD = 2      # ... unless the last volume you read got this many stars or fewer
WEIGHTS = dict(TODAY)   # measured per profile (weights.py): 5-star weight, saved books as favourites, fame of classics
SAVED_DNA = []          # book DNA of the books on "Will ich lesen" and saved with the button
SERIES_CONFIRMED = None   # names (lower case) of the real series (engine/next_volumes.mjs seriesPlan), None = all


def _series_days(before_date, today):
    try:
        return (date.fromisoformat(today[:10]) - date.fromisoformat(before_date["read_at"][:10])).days
    except (TypeError, ValueError, KeyError):
        return None


def series_continue(before_books, shelf_):
    """Later volumes of your series: the volume right before is read, all volumes you rated average at least
SERIES_MEAN (one weak volume in between does not end a series), and the last one was not very bad.
Only real series (a known number of volumes): a book DNA guess like "volume 2 of The Midnight Library" is none."""
    so_far = _earlier_volumes(before_books)
    points = []
    series_continue.why = {}   # next volumes of your series (source "series") that got no points, and why (report)
    for e in shelf_:
        e["vorband"] = None
        mine = e.get("source") == "series"

        def no(why):
            if mine:
                series_continue.why[e["key"]] = why
            points.append(np.nan)

        if not e["sequel"] or not e.get("series_fresh", True):   # not for old series
            no("Band davor vor über einem Jahr gelesen" if e["sequel"] else "keine Bandnummer ab 2")
            continue
        name = (e["series_name"] or "").lower()
        if SERIES_CONFIRMED is not None and name not in SERIES_CONFIRMED:
            no(f"keine bestätigte Reihe („{e['series_name']}“)")
            continue
        before_date = _previous_volume(e, so_far)
        if not before_date:
            no(f"Band davor nicht gefunden (Reihe „{e['series_name']}“)")
            continue
        e["vorband"] = before_date
        if before_date["series_number"] < e["series_number"] - 1:
            no(f"Band {e['series_number'] - 1} fehlt")
            continue
        rated = [v["stars"] for v in so_far.get(name, []) if v["series_number"] < e["series_number"] and v["stars"]]
        if not rated:
            no("keine Sterne für die Bände davor")
            continue
        mean = float(np.mean(rated))
        if before_date["stars"] and before_date["stars"] <= SERIES_BAD:
            no(f"Band davor nur {before_date['stars']:g} ★")
            continue
        if mean < SERIES_MEAN:
            no(f"Bände davor im Schnitt nur {mean:.2f} ★".replace(".", ","))
            continue
        # better liked series first, and among equal ones the series you read more recently
        days = _series_days(before_date, series_continue.today) if getattr(series_continue, "today", None) else None
        fresh = 0.5 * max(0.0, 1 - days / 365) if days is not None else 0.0
        # two editions of one volume ("Mehr von uns Kindern aus Bullerbü" and the Swedish "Mera om oss barn i
        # Bullerbyn"): the one in the language of the volume you read wins, the other is left out (_volume)
        points.append(mean + 1 + fresh + 0.001 * _shared_words(e["title"], before_date.get("title")))
    return np.array(points)


def _shared_words(a, b):
    words = lambda t: {w for w in re.findall(r"\w{3,}", str(t or "").lower())}
    return len(words(a) & words(b))


def _volume(e):
    """One volume of a series, whatever its title: only one edition of it per page"""
    return f"band:{e['series_name'].lower()}|{e['series_number']}" if e.get("series_name") and e.get("series_number") else None


def readers_liked(before_books, shelf_):
    """goodbooks-10k: how strongly the readers of your liked books liked the candidate too (server/goodbooks.js)"""
    return np.array([e["readers"]["score"] if e.get("readers") else np.nan for e in shelf_])


def friends_love(before_books, shelf_):
    return np.array([max(f["stars"] for f in e["friends"]) + 0.3 * len(e["friends"]) if e.get("friends") else np.nan for e in shelf_])


def _close(before_books, shelf_):
    """Close to your favourites in book DNA, with the profile's measured weights (weights.py) when it has any"""
    w = WEIGHTS
    if w["five"] == TODAY["five"] and w["saved"] == TODAY["saved"]:
        return _similar_to_favorites(before_books, shelf_, "dna_v")
    return close_to_favorites(before_books, shelf_, w["five"], SAVED_DNA, w["saved"])


def fits_you(before_books, shelf_):
    if not any(v["stars"] >= FAVORITES for v in before_books):
        return None
    p = _rank(_close(before_books, shelf_))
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
    if lane == "readers":
        return readers_liked(before_books, shelf_)
    if not before_books and lane not in ("new", "klassiker"):
        return None   # without books of your own only what is well known: new and popular, classics (by fame)
    if lane == "authors":   # only authors you like on average (not all you know)
        p = authors_new(before_books, shelf_, None)
        return np.where(np.nan_to_num(p, nan=0) >= LIKED - 0.25, p, np.nan)
    if lane == "similar":
        return fits_you(before_books, shelf_)
    if lane == "phase":
        return phase(before_books, shelf_, None)
    if lane == "new":   # what Hardcover/Open Library named as read a lot in the last 30 days gets a bonus (server/works.js)
        trending = {e["key"] for e in shelf_ if e.get("trending")}
        return popular_new(before_books, shelf_, None, day=today, trending=trending)
    if lane == "klassiker":   # only books first published at least CLASSIC_YEARS ago, also from classic stock topics
        oldest = int(today[:4]) - CLASSIC_YEARS   # ("Moderne Klassiker seit 1990" named books from 2018)
        p = known_classic(before_books, shelf_, None, similar=_close(before_books, shelf_), fame_weight=WEIGHTS["fame"])
        return np.array([w if (e["year"] and e["year"] <= oldest) or (not e["year"] and e.get("classic")) else np.nan
                         for w, e in zip(p, shelf_)])
    return None


def factors(time_travel, mixed=None):
    """Time-travel result → {name: "liked this much more often than chance"}; mixed (lane_mix.py): own test
    weighed against the other profiles, used when there is one"""
    if mixed:
        return {name: e["factor"] for name, e in mixed.items() if e["factor"] is not None}
    if not time_travel or not time_travel.get("methods"):
        return {}
    methods = time_travel["methods"]
    if not next((m["liked"] for m in methods if m["name"].startswith("Zufall")), None):
        return {}
    return {m["name"]: factor(m, methods) for m in methods}


def _core(e):
    """Title without subtitle, only letters and digits, with last name (to spot duplicate books)"""
    t = re.split(r"\s*[:.–—]\s", str(e["title"] or ""))[0].lower()
    return "kern:" + "".join(c for c in t if c.isalnum()) + "|" + _author(e["author"])


def lanes(inp, content=None, friends=None, time_travel=None, mixed=None):
    """→ {wege: [{id, name, erklaerung, faktor, buecher: [{key, title, author, year, grund, sterne, quelle}]}], knoepfe}"""
    global AXES, SERIES_CONFIRMED, WEIGHTS, SAVED_DNA
    WEIGHTS = {**TODAY, **{k: v for k, v in ((time_travel or {}).get("weights") or {}).items() if k in TODAY}}
    AXES = len(inp.get("axes") or []) or AXES
    today = inp.get("today") or date.today().isoformat()
    confirmed = inp.get("series_confirmed")
    SERIES_CONFIRMED = {str(n).lower() for n in confirmed} if confirmed is not None else None
    series_continue.today = today
    before_books, candidates = shelf(inp, content, friends)
    series_names_off = shelf.series_names
    series_names_titles = sorted(set(shelf.series_names_titles))
    next_volumes = list(inp.get("next_volumes_dropped") or []) + list(shelf.next_volumes)   # report: what became of the next volumes of your series
    fresh_sequels(before_books, candidates, today)
    liked = liked_by_readers(inp.get("goodbooks"), before_books)
    for e in candidates:
        e["readers"] = match(e, liked, inp.get("goodbooks"))
    lane_keys, never, saved = buttons(inp, today)
    # what is on your wish list is shown by the app at the top, not again in the lanes
    estimate = estimator(before_books)
    # your Spotify audiobooks (no book of yours yet): only the estimate, the app shows them in their own row
    spotify = {e["key"]: round(estimate(e), 2) for e in candidates if e["source"] == "spotify"}
    # the wish list books with friends and the volume before (for its groups by reason, wishlist.stack)
    wish_entries = {e["work"]: e for e in candidates}
    next_volumes += [{"title": e["title"], "why": "von dir ausgeblendet"} for e in candidates if e["source"] == "series" and e["key"] in lane_keys]
    SAVED_DNA = [e["dna_v"] for e in candidates if e["source"] == "tbr" and e["dna_v"] is not None] + list(saved)
    candidates = [e for e in candidates if e["key"] not in lane_keys and e["source"] not in ("tbr", "spotify")]
    authors = author_info(before_books)
    last = [v for v in sorted(before_books, key=lambda v: v["read_at"]) if v["dna_v"] is not None][-3:]
    fac = factors(time_travel, mixed)
    # for "Wie wird das berechnet?": own value with range, the other profiles, how much your own counts
    detail = {name: {k: e[k] for k in ("own", "own_low", "own_high", "group", "weight") if k in e}
              for name, e in (mixed or {}).items()}
    calculations = []
    for lane, name, explanation, test_name in LANES:
        if lane != "series":   # later volumes only in the lane "Reihe weiterlesen"
            shelf_ = [e for e in candidates if not e["sequel"] or e["series_ok"]]
        else:
            shelf_ = candidates
        p = _calculation(lane, before_books, shelf_, today)
        if p is None or not np.isfinite(p).any():
            continue
        calculations.append((fac.get(test_name), lane, name, explanation, shelf_, p, detail.get(test_name)))
    # Distribute: the special lanes first (otherwise "Passt zu dir" takes all their books), then the general ones
    calculations.sort(key=lambda r: SPREAD.index(r[1]))
    used, result, rest = set(), [], []
    for factor, lane, name, explanation, shelf_, p, measured in calculations:
        valid = [i for i in np.argsort(-np.where(np.isfinite(p), p, -np.inf), kind="stable") if np.isfinite(p[i])]
        rest.append((lane, shelf_, valid))
        # also by title without subtitle + last name: otherwise a book stood in two lanes, with and without subtitle
        chosen = [i for i in valid if shelf_[i]["work"] not in used and _core(shelf_[i]) not in used
                  and _volume(shelf_[i]) not in used][:SELECTION]
        selection = [shelf_[i] for i in chosen]
        for e in selection:
            e["_stars"] = estimate(e) + button_effect(e, never, saved)
        # the order measured for this profile (weights.py): the lane's own rule; the star estimate only where it won
        if WEIGHTS["order"] == "estimate":
            selection.sort(key=lambda e: -e["_stars"])
        else:
            if WEIGHTS["order"] == "tie" and selection:   # the estimate decides only among near-equal books
                selection = [selection[j] for j in tie_order([p[i] for i in chosen], [e["_stars"] for e in selection])]
            selection.sort(key=lambda e: button_effect(e, never, saved) < 0)   # near "Nicht für mich" last
        books, author_count = [], {}
        entry = lambda e: {"key": e["key"], "work": e["work"], "title": e["title"], "author": e["author"], "year": e["year"] or None,
                             "reason": reason(lane, e, before_books, authors, last), "stars": round(e["_stars"], 2),
                             "source": "Freund:in" if e.get("friend") and not e["source"] else (e["source"] or e["source"]),
                             # for the app (filter by tag, cover, pages, online rating)
                             "tags": list(e["tags"])[:12], "pages": e["pages"] or None, "online": e["online"],
                             "image": (e["hc"].get("image") or "") if isinstance(e["hc"], dict) else "",
                             "isbn": (e["hc"].get("isbn") or "") if isinstance(e["hc"], dict) else "",
                             "series_name": e["series_name"], "series_number": e["series_number"] or None,
                             "titles": e.get("titles")}
        for e in selection:
            a = _author(e["author"])
            if lane not in ("series", "authors") and author_count.get(a, 0) >= 1:
                continue   # otherwise one author per lane (except for series and favourite authors)
            if author_count.get(a, 0) >= 3:
                continue
            author_count[a] = author_count.get(a, 0) + 1
            if _volume(e) in used:
                continue   # another edition of this volume is already in this lane
            used.add(e["work"])
            used.add(_core(e))
            if _volume(e):
                used.add(_volume(e))
            books.append(entry(e))
            if len(books) >= PER_LANE:
                break
        if books:
            result.append({"id": lane, "name": name, "explanation": explanation,
                             "factor": round(factor, 2) if factor is not None else None, "measured": measured,
                             "books": books, "_entry": entry})
    # "Mehr": every lane gets more books (up to PER_LANE_MORE), in its own order. The first PER_LANE of each lane stay
    # different, after that a book may also stand in a second lane.
    for lane, shelf_, valid in rest:
        w = next((x for x in result if x["id"] == lane), None)
        if w is None:
            continue
        inside = {b["work"] for b in w["books"]} | {_core(b) for b in w["books"]} | {_volume(b) for b in w["books"]}
        more, author_count = [], {}
        for b in w["books"]:
            author_count[_author(b["author"])] = author_count.get(_author(b["author"]), 0) + 1
        for i in valid:
            if len(w["books"]) + len(more) >= PER_LANE_MORE:
                break
            e = shelf_[i]
            if e["work"] in inside or _core(e) in inside or (_volume(e) and _volume(e) in inside):
                continue
            a = _author(e["author"])
            if author_count.get(a, 0) >= (3 if lane in ("series", "authors") else 1):
                continue
            author_count[a] = author_count.get(a, 0) + 1
            inside.add(e["work"])
            inside.add(_core(e))
            inside.add(_volume(e))
            e["_stars"] = estimate(e) + button_effect(e, never, saved)
            more.append(w["_entry"](e))
        w["more"] = more
    for w in result:
        w.pop("_entry", None)
    in_series_lane = {b["key"] for w in result if w["id"] == "series" for b in w["books"] + w.get("more", [])}
    why = getattr(series_continue, "why", {})
    for e in candidates:
        if e["source"] == "series":
            next_volumes.append({"title": e["title"], "why": "in „Reihe weiterlesen“" if e["key"] in in_series_lane
                                 else why.get(e["key"], "Weg schon voll")})
    # Display: measured lanes by their factor, unmeasured ones after them (in fixed order)
    order = [w[0] for w in LANES]
    result.sort(key=lambda w: (-(w["factor"] if w["factor"] is not None else 0), order.index(w["id"])))
    return {"lanes": result, "candidates": len(candidates),
            "estimate": estimate.numbers,   # deviation, average, books with online rating (shown in the app)
            "weights": {k: WEIGHTS[k] for k in TODAY},   # measured weights in use (weights.py, shown in the app)
            "buttons": {"aus": len(lane_keys), "nicht_fuer_mich": len(never), "saved": len(saved)},
            "series_names": series_names_off,   # this many entries were only the name of a series
            "series_names_titles": series_names_titles,   # which ones (for the report)
            "other_title": sorted(set(shelf.other_title)),   # read under another title (the app's check), dropped
            "next_volumes": next_volumes,   # [{title, why}]: next volumes of your series and what became of them (report)
            # Python computes everything the app shows (JavaScript only displays)
            "stack": stack(inp, content, before_books, estimate, authors, last, wish_entries, [w["id"] for w in result], today),
            "spotify": spotify,   # {key: estimated stars} (ui/pages/recs.js sorts the Spotify row by it)
            "fits": fit_check(inp, content, before_books),
            "profile": reading_profile(before_books)}


START_PROFILE = "_start"   # row in rec_lanes for profiles the engine has not computed yet (server/engine_state.js)


def start_lanes(inputs, content=None):
    """Suggestions for a brand-new profile, before its first run: the lanes of a profile without books (new
    and popular, classics by fame; no friends' favourites, someone new does not follow anyone yet) over the pool and catalog of all profiles. Nobody's wish list,
    Spotify playlists or buttons go in."""
    candidates, seen = [], set()
    for e in inputs:
        for k in e.get("candidates") or []:
            if k.get("source") in ("tbr", "spotify") or k.get("saved") or k["key"] in seen:
                continue
            seen.add(k["key"])
            candidates.append(k)
    first = inputs[0]
    inp = {"profile": START_PROFILE, "today": first.get("today"), "axes": first.get("axes"), "tags": first.get("tags"),
           "books": [], "candidates": candidates, "feedback": [], "series_only": first.get("series_only")}
    w = lanes(inp, content, None, None)
    return {"lanes": w["lanes"], "candidates": w["candidates"], "start": True}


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
         f"{w['buttons']['saved']}× „Will ich lesen“ fließen in die Sortierung ein."
         + (f" {w['series_names']} Einträge waren nur der Name einer Reihe und fallen weg"
            + (f" ({', '.join(w['series_names_titles'][:10])})" if w.get("series_names_titles") else "") + "." if w.get("series_names") else ""), ""]
    if w.get("other_title"):
        z += [f"**Schon gelesen unter anderem Titel** (Bücher von Freund:innen, nicht vorgeschlagen): {len(w['other_title'])} ("
              + ", ".join(w["other_title"][:10]) + ")", ""]
    if w.get("next_volumes"):
        z += [f"**Nächste Bände deiner Reihen** ({len(w['next_volumes'])}): "
              + "; ".join(f"{v['title']} ({v['why']})" for v in w["next_volumes"][:30]), ""]
    for lane in w["lanes"]:
        f = f" · {lane['factor']:.1f}× besser als Zufall".replace(".", ",") if lane.get("factor") else " · noch nicht gemessen"
        if lane.get("factor") and lane.get("measured") and "own" not in lane["measured"]:
            f += " (von den anderen Profilen)"
        z.append(f"**{lane['name']}** ({len(lane['books'])} Bücher{f})")
        for b in lane["books"][:show_items]:
            sp = " · gratis auf Spotify" if (b.get("spotify") or {}).get("link") else ""
            z.append(f"- {b['title']} – {b['author']}: {b['reason']}{sp}")
        z.append("")
    st = w.get("stack") or {}
    if st.get("all_items"):
        names = {b["key"]: b["title"] for b in st["all_items"]}
        z.append(f"**Will ich lesen** ({len(st['all_items'])} Bücher): jetzt lesen: " + ", ".join(names[k] for k in st["now"]))
        z.append("")
    pa = [b for b in w.get("fits") or [] if b.get("finished")]
    if pa:
        z.append(f"**Passt das zu dir?** Bei {sum(1 for b in pa if b['correct'])} von {len(pa)} zuletzt beendeten Büchern lag die Schätzung "
                 f"höchstens einen halben Stern daneben.")
        z.append("")
    return z
