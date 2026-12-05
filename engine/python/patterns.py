"""Patterns in your reading. Only for understanding, in the check report.

1. Mood / variety: if your last 3 books were above your average on a book DNA axis (e.g. heavy), is the next
   one more likely above too (momentum) or below (counter-move)? And does the season help?
2. Pace: do pages per day go together with your stars?
3. Your buttons on the suggestions: how many there are.
"""

from datetime import date

import numpy as np
from scipy.stats import spearmanr

from features import read_date

RECENT = 3          # this many last books make up "your mood right now"
MIN_BEFORE = 10
SEASON_MIN = 3  # this many books from the same months of earlier years are needed for the season estimate


def _day(text):
    try:
        return date.fromisoformat(str(text)[:10].replace("/", "-"))
    except ValueError:
        return None


def mood(inp):
    """→ {buecher, achsen: [{achse, zusammenhang, muster, fehler: {schnitt, schwung, gegenbewegung, jahreszeit}}]}"""
    axis_list = inp["axes"]
    books = sorted([b for b in inp["books"] if b.get("shelf") in ("read", "did-not-finish") and read_date(b)
                      and (b.get("dna") or {}).get("axes") and _day(read_date(b))], key=read_date)
    if len(books) < MIN_BEFORE + 20:
        return None
    values = np.array([[np.nan if x is None else x for x in (b["dna"]["axes"] + [None] * len(axis_list))[:len(axis_list)]]
                      for b in books], dtype=float)
    months = [_day(read_date(b)).month for b in books]
    years = [_day(read_date(b)).year for b in books]
    result = []
    for a, name in enumerate(axis_list):
        before_dev, after_dev = [], []
        error = {"mean_value": [], "schwung": [], "gegenbewegung": [], "jahreszeit": []}
        for i in range(MIN_BEFORE, len(books)):
            column = values[:i, a]
            target = values[i, a]
            last = values[i - RECENT:i, a]
            if np.isnan(target) or np.isnan(last).any():
                continue
            mean_value = np.nanmean(column)
            now = last.mean()
            before_dev.append(now - mean_value)
            after_dev.append(target - mean_value)
            same_items = [values[j, a] for j in range(i) if years[j] != years[i]
                       and min(abs(months[j] - months[i]), 12 - abs(months[j] - months[i])) <= 1 and not np.isnan(values[j, a])]
            error["mean_value"].append(abs(target - mean_value))
            error["schwung"].append(abs(target - now))
            error["gegenbewegung"].append(abs(target - np.clip(2 * mean_value - now, 1, 5)))
            error["jahreszeit"].append(abs(target - (np.mean(same_items) if len(same_items) >= SEASON_MIN else mean_value)))
        if len(before_dev) < 20:
            continue
        r = float(spearmanr(before_dev, after_dev).statistic)
        patterns = "Schwung" if r > 0.15 else "Gegenbewegung" if r < -0.15 else "kein klares Muster"
        result.append({"axis": name, "zusammenhang": r, "patterns": patterns,
                         "error": {k: float(np.mean(v)) for k, v in error.items()}})
    return {"books": len(books), "axis_list": result}


def tempo(inp):
    """→ {gruppen: [{format, buecher, rang_tempo, schnell, langsam}]} – Seiten pro Tag gegen Sterne"""
    rows = []
    for b in inp["books"]:
        if b.get("shelf") != "read" or b.get("stars") is None or not b.get("pages"):
            continue
        start, end = _day(b.get("date_started")), _day(b.get("date_read"))
        if not start or not end or end < start:
            continue
        days = (end - start).days + 1
        if days > 365:
            continue   # vermutlich lange liegen gelassen
        rows.append((b.get("format") or "book", b["pages"] / days, b["stars"]))
    groups = []
    for name, choice in (("all_items", None), ("Buch", "book"), ("Hörbuch", "audio")):
        part = [z for z in rows if choice is None or z[0] == choice]
        if len(part) < 20:
            continue
        tempo_ = np.array([z[1] for z in part])
        stars = np.array([z[2] for z in part])
        top = tempo_ >= np.quantile(tempo_, 2 / 3)
        bottom = tempo_ <= np.quantile(tempo_, 1 / 3)
        groups.append({"format": name, "books": len(part), "rang_tempo": float(spearmanr(tempo_, stars).statistic),
                        "schnell": float(stars[top].mean()), "langsam": float(stars[bottom].mean())})
    return {"groups": groups} if groups else None


def buttons(inp):
    """How many Gemerkt / Später / Nicht für mich are there, and how many saved ones have you read since?"""
    items = inp.get("feedback") or []
    if not items:
        return {"total": 0}
    number_value = {}
    for f in items:
        number_value[f["match_kind"]] = number_value.get(f["match_kind"], 0) + 1
    read_at = {b.get("key") for b in inp["books"] if b.get("shelf") in ("read", "did-not-finish", "currently-reading")}
    saved_read = sum(1 for f in items if f["match_kind"] == "saved" and f["key"] in read_at)
    return {"total": len(items), "arten": number_value, "saved_read": saved_read}
