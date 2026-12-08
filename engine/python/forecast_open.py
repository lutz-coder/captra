"""The year forecast with the books you are reading right now (since 4.7). Extends forecast.py.

forecast.py draws stretches of past days and counts the books finished in them. The books you have already started
are hidden in there: at the beginning of every drawn stretch you also had books half read. So it does not know that
you are at 80 % of a book now. Simply adding your open books on top would count them twice.

Here the two parts are split cleanly:

  1. Open books: in every one of the 4000 runs each book you are reading gets a pace, drawn from the engine's pace
     distribution of your finished books (reading_pace.py), without the paces at which you would already be done. Your
     last entry is where you were, and its pace weights the draws (stats/reading_forecast.js 6.). Then the days are
     played through, open books of a kind share your reading time (like the app's "Gerade lese ich"). Counted: the
     books finished before New Year's Eve.
  2. New books: only what you started AND finished within a past stretch of the same length. Drawn from all past
     stretches, recent ones more often (half-life variants).
  3. Both together give the distribution. The calibration (forecast.py) tests it at the same past points: there
     the open books are the ones you had started before that point and not finished yet. It competes with the other
     variants by the interval score and is only used if it wins.
"""

from datetime import date

import numpy as np

from entry_progress import DEFAULT_FACTOR, DEFAULT_SIGMA
from reading_pace import _history, _prepare, draw

HALF_LIVES = (60, 180, None)
NEARLY_DONE = 0.05               # like stats/reading_forecast.js: "actually finished" with 5 % left
POOL = 4000                      # paces drawn per kind, then filtered per book
DEFAULT_PACE = {"window": 20, "half_life": None, "smooth": True}


def pace_config(reading):
    """The pace variant reading_pace.py chose for books (or audiobooks), else a default; plus the entry width"""
    groups = (reading or {}).get("groups") or {}
    g = groups.get("book") or groups.get("audio") or {}
    config = {k: g[k] for k in DEFAULT_PACE} if all(k in g for k in DEFAULT_PACE) and g.get("window") else dict(DEFAULT_PACE)
    config["entry_sigma"] = ((reading or {}).get("entry") or {}).get("sigma") or DEFAULT_SIGMA
    config["entry_factor"] = ((reading or {}).get("entry") or {}).get("factor") or DEFAULT_FACTOR
    return config


def entry_weights(values, pace, days, sigma):
    """Weights of the drawn paces from your entry (like entryRange in reading_forecast.js), None without entry"""
    if not (pace > 0 and days > 0 and sigma):
        return None
    width = sigma / np.sqrt(days)
    logs = -((np.log(values) - np.log(pace)) ** 2) / (2 * width * width)
    w = np.exp(logs - logs.max())
    return w / w.sum()


def _ordinal(text):
    try:
        return date.fromisoformat(str(text)[:10]).toordinal()
    except ValueError:
        return None


def method_name(half_life):
    weight = f"Halbwertszeit {half_life} Tage" if half_life else "alle Zeiträume gleich"
    return f"Offene Bücher + neue Bücher, {weight}"


def periods_of(inp):
    """read_periods from python_input.mjs → [(start, end, group, eff_days)] as ordinals"""
    out = []
    for p in inp.get("read_periods") or []:
        start, end = _ordinal(p.get("start")), _ordinal(p.get("end"))
        if start is None or end is None:
            continue
        out.append((min(start, end), end, p.get("group") or "book", float(p.get("eff_days") or 1)))
    return out


def new_counts(periods, first, last_known, horizon):
    """For every past window start s (s + horizon ≤ last_known): books started after s and finished within
    (s, s + horizon]. → (window starts as ordinals, counts)"""
    starts = np.arange(first, last_known - horizon + 1)
    if not len(starts):
        return starts, np.zeros(0)
    counts = np.zeros(len(starts))
    for start, end, _, _ in periods:
        if end > last_known:
            continue
        # windows that contain the whole book: s < start and end ≤ s + horizon
        lo, hi = end - horizon, start - 1
        i, j = max(lo, first) - first, min(hi, last_known - horizon) - first
        if i <= j:
            counts[i:j + 1] += 1
    return starts, counts


def draw_new(starts, counts, at, half_life, rng, draws):
    """Books started and finished in a window, drawn from past windows (recent ones more often)"""
    if not len(counts):
        return np.zeros(draws)
    weights = np.ones(len(counts)) if not half_life else 0.5 ** ((at - starts) / half_life)
    return counts[rng.choice(len(counts), size=draws, p=weights / weights.sum())]


def pace_pool(samples, at, config, rng, draws=POOL):
    """Paces per kind from the books finished before `at` (reading_pace.draw) → {group: array} (missing kind: other)"""
    pools = {}
    for group in ("book", "audio"):
        own = [s for s in samples if s["group"] == group and s["end"] < at]
        history = _history(own, config["window"])
        if len(history) >= 3:
            pools[group] = draw(history, at, config["half_life"], config["smooth"], rng, draws)
    for group, other in (("book", "audio"), ("audio", "book")):
        if group not in pools and other in pools:
            pools[group] = pools[other]
    return pools


def finished_open(books, pools, horizon, rng, draws, sigma=DEFAULT_SIGMA, factor=DEFAULT_FACTOR):
    """books: [{group, pages, units, entered, entry_units}] → how many of them are finished within `horizon` days,
    `draws` times. Each book draws its own pace (conditioned on what is known), open books of a kind share the day.
    entered/entry_units: your last entry (pages, reading units until then): where you were, and how fast."""
    books = [b for b in books if b["group"] in pools and b["pages"] > 0]
    if not books:
        return np.zeros(draws)
    paces, left = [], []
    for b in books:
        pool = pools[b["group"]]
        entered, entry_units = b.get("entered", 0.0), b.get("entry_units", 0.0)
        after = max(0.0, b["units"] - entry_units) if entered > 0 else b["units"]
        nearly = b["pages"] * (1 - NEARLY_DONE)
        cap = (nearly - entered) / after if after > 0 and entered < nearly else np.inf
        f = factor if entered > 0 else 1.0   # after your entry: the measured factor (entry_progress.py), like the app
        kept = pool[(pool > 0) & (pool < cap / f)]
        if len(kept) < 10:
            # open longer than any pace allows: nearly done
            kept = np.array([min(cap / f * 0.999, float(pool.min()))])
        weights = entry_weights(kept, entered / entry_units, entry_units, sigma) if entered > 0 and entry_units > 0 else None
        p = rng.choice(kept, size=draws, p=weights) * f
        paces.append(p)
        left.append(np.maximum(b["pages"] * NEARLY_DONE, b["pages"] - entered - p * after))
    paces, left = np.array(paces).T, np.array(left).T          # (draws, books)
    groups = np.array([b["group"] for b in books])
    done = np.zeros(draws)
    alive = np.ones_like(left, dtype=bool)
    for _ in range(horizon):
        if not alive.any():
            break
        share = np.zeros_like(left)
        for g in ("book", "audio"):
            cols = groups == g
            if cols.any():
                n = alive[:, cols].sum(axis=1, keepdims=True)
                share[:, cols] = np.where(alive[:, cols], 1 / np.maximum(n, 1), 0)
        left = left - paces * share
        finished = alive & (left <= 1e-9)
        done += finished.sum(axis=1)
        alive &= ~finished
    return done


def open_at(periods, current, cut, today):
    """The books open at day `cut`: started on or before it and finished after it (or still open today).
    Reading units so far estimated from the share of the reading period (load spread evenly)."""
    books = []
    for start, end, group, eff in periods:
        if start <= cut < end:
            days = end - start + 1
            books.append({"group": group, "pages": 0, "units": eff * (cut - start + 0.5) / days, "entered": 0.0, "entry_units": 0.0,
                          "_end": end, "_days": days, "_eff": eff})
    for c in current:
        start = _ordinal(c.get("start"))
        if start is not None and start <= cut:
            share = (cut - start + 0.5) / max(0.5, today - start + 0.5)
            books.append({"group": c["group"], "pages": c["pages"], "units": c["units"] * share, "entered": 0.0, "entry_units": 0.0})
    return books


def calibrate_open(inp, counts, first, horizon, cuts, pace_config, rng, draws=1000):
    """Rows like forecast.calibrate for the open-books variants (one per half-life), at the same test points"""
    from forecast import interval_score, QUANTILES   # noqa: PLC0415 (avoid an import cycle)
    samples = _prepare(inp.get("reading_samples"))
    periods = periods_of(inp)
    today = _ordinal(inp["today"])
    pages = {(s["start"], s["end"]): s["pages"] for s in samples}
    current = inp.get("open_books") or []
    if not samples or not periods:
        return []
    results = {h: {"inside": [], "widths": [], "scores": [], "errors": []} for h in HALF_LIVES}
    tested = 0
    for t in cuts:
        cut = first + t
        pools = pace_pool(samples, cut + 1, pace_config, rng, draws)
        if not pools:
            continue
        books = []
        for b in open_at(periods, current, cut, today):
            if not b["pages"]:
                b["pages"] = pages.get((b["_end"] - b["_days"] + 1, b["_end"]), 0)
            books.append(b)
        opened = finished_open(books, pools, horizon, rng, draws)
        starts, news = new_counts(periods, first, cut, horizon)
        actual = counts[t + 1:t + 1 + horizon].sum()
        tested += 1
        for h in HALF_LIVES:
            sims = opened + draw_new(starts, news, cut, h, rng, draws)
            low, mid, high = np.quantile(sims, QUANTILES)
            r = results[h]
            r["inside"].append(low <= actual <= high)
            r["widths"].append(high - low)
            r["scores"].append(interval_score(low, high, actual))
            r["errors"].append(abs(mid - actual))
    if not tested:
        return []
    return [{"name": method_name(h), "block": -1, "half_life": h, "tests": tested, "open": True,
             "coverage": float(np.mean(r["inside"])), "width": float(np.mean(r["widths"])),
             "score": float(np.mean(r["scores"])), "error": float(np.mean(r["errors"]))} for h, r in results.items()]


def simulate_open(inp, counts, first, days_left, half_life, pace_config, rng, draws):
    """The forecast with this variant: open books now + new books → `draws` totals"""
    samples = _prepare(inp.get("reading_samples"))
    today = _ordinal(inp["today"])
    pools = pace_pool(samples, today + 1, pace_config, rng, POOL)
    books = [{"group": b.get("group") or "book", "pages": float(b.get("pages") or 0), "units": float(b.get("units") or 0),
              "entered": float(b.get("entered") or 0), "entry_units": float(b.get("entry_units") or 0)}
             for b in inp.get("open_books") or []]
    sigma = pace_config.get("entry_sigma") or DEFAULT_SIGMA
    factor = pace_config.get("entry_factor") or DEFAULT_FACTOR
    opened = finished_open(books, pools, days_left, rng, draws, sigma, factor) if pools else np.zeros(draws)
    starts, news = new_counts(periods_of(inp), first, today, days_left)
    return opened + draw_new(starts, news, today, half_life, rng, draws), len(books)
