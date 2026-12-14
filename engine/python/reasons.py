"""The star estimate, your buttons ("Nicht für mich", "Gemerkt", "Später") and the reason shown with every
suggestion (always from YOUR books)."""

from datetime import date

import numpy as np

from time_travel import FAVORITES, _author
from candidates import _stars, AXES


LATER_DAYS = 30     # "Später": do not show for this long
BUTTON_NEAR = 1.5       # book DNA distance below which a book is "similar" to a book you pressed a button on
OPENLIBRARY_SOURCE = "Vorrat: Gerade gefragt (Open Library)"   # like OPENLIBRARY_SOURCE in server/works.js
# stock sources of books that are read a lot right now (server/works.js trendingBooks, seedOpenlibrary, TOPICS)
# (only to keep their names out of the "Klassiker" reason; "read a lot right now" is the candidate's "trending")
TRENDING_SOURCES = {OPENLIBRARY_SOURCE, "Vorrat: Neu und viel gelesen (Hardcover)", "Vorrat: Gerade viel gelesen (Hardcover)",
                    "Vorrat: Neu und gelobt", "Vorrat: Neu und beliebt (Hardcover)"}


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

    def estimate(e):
        return float(np.clip(e["online"] + dev, 1, 5)) if e["online"] is not None else mean_value
    # your numbers for "Wie wird das berechnet?" on Vorschläge (ui/pages/recs.js drawFormulas)
    estimate.numbers = {"deviation": round(dev, 2), "mean": round(mean_value, 2), "online_books": len(mit)}
    return estimate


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
    if lane == "readers":
        because = [f"„{t.split(' (')[0]}“" for t in ((e.get("readers") or {}).get("because") or [])[:2]]
        return f"Wer {' und '.join(because)} mochte, mochte es oft auch" if because else ""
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
        asked = "gerade viel gelesen · " if e.get("trending") else ""   # named by a trending list lately (server/works.js)
        return asked + f"erschienen {e['year']}" + (f", ähnlich wie {_how(near[:1])}" if near else "")
    if lane == "klassiker":
        origin = e.get("origin", "")
        topic = origin[len("Vorrat: "):] if origin.startswith("Vorrat: ") and origin not in TRENDING_SOURCES else ""
        return ", ".join(x for x in (topic or "Klassiker", f"ähnlich wie {_how(near[:1])}" if near else "") if x)
    return f"ähnlich wie {_how(near)}" if near else ""
