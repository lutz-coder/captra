"""When will you finish the book you are reading? The range of your pace, as a distribution (Monte Carlo), and how
reliable it is (calibration). The same idea as forecast.py, for single books instead of the year.

The app (public/js/stats/reading_forecast.js) computes your "solo pace" per book: pages ÷ reading days, where a day
with two open books counts half for each. The middle is all pages ÷ all reading days of your last 20 books. The range so
far is the slower and the faster quarter of those books (25 % and 75 % value).

Here the engine checks whether a better range exists:

  1. Monte Carlo: draw the pace of "the next book" from your finished books, 4000 times. Variants: how many recent
     books (10, 20, 40), how strongly recent books count (half-life 180 / 365 days or all equal), and with or without
     smoothing (a little random spread around every drawn pace, so the range is not stuck to your few books).
     The 10 % and 90 % value of the drawn paces give the range: the slow pace gives the late date.
  2. Calibration: for each of your recent books (with a real start date), the engine knows only the books finished
     before it started, computes the range, and checks whether that book's real pace lay inside.
  3. Choice: interval score on the log scale (width plus a penalty for every miss; log, so thick and thin books
     count alike). The app's old range takes part. If it wins, it stays.

The app takes the chosen range and calculates ahead with its own day-by-day simulation (open books share the pace),
so the result stays fresh when you start a book during the day. Books and audiobooks separately.
It also gets the whole distribution (1 % to 99 % values): for a book you have been reading for a while without
finishing, the fast paces at which you would already be done are impossible, so the app drops them and the range
narrows the longer you read.
"""

from datetime import date

import numpy as np

DRAWS = 4000
TEST_DRAWS = 1000
QUANTILES = (0.1, 0.5, 0.9)
NOMINAL = QUANTILES[2] - QUANTILES[0]
WINDOWS = (10, 20, 40)            # this many most recently finished books
HALF_LIVES = (180, 365, None)     # in days, by finishing date (None = all books equal)
SMOOTH = (False, True)
APP_SAMPLE = 20                   # like SAMPLE_BOOKS in reading_forecast.js
APP_SPREAD = (0.25, 0.75)         # like SPREAD
MIN_SAMPLES = 3                   # like MIN_SAMPLES
MAX_TESTS = 40
MIN_TESTS = 8
SEED = 20261206


def _ordinal(text):
    try:
        return date.fromisoformat(str(text)[:10]).toordinal()
    except ValueError:
        return None


def method_name(window, half_life, smooth):
    weight = f"Halbwertszeit {half_life} Tage" if half_life else "alle gleich"
    return f"Monte Carlo, letzte {window} Bücher, {weight}" + (", geglättet" if smooth else "")


def interval_score(low, high, actual, alpha=1 - NOMINAL):
    return (high - low) + (2 / alpha) * max(0.0, low - actual) + (2 / alpha) * max(0.0, actual - high)


def _prepare(samples):
    """Samples from python_input.mjs → usable ones, newest first: {group, solo, eff_days, pages, start, end, real}"""
    out = []
    for s in samples or []:
        start, end = _ordinal(s.get("start")), _ordinal(s.get("end"))
        if start is None or end is None or not s.get("solo") or s["solo"] <= 0 or not s.get("eff_days"):
            continue
        out.append({"group": s.get("group") or "book", "solo": float(s["solo"]), "eff_days": float(s["eff_days"]),
                    "pages": float(s.get("pages") or 0), "start": start, "end": end, "real": bool(s.get("real_start"))})
    return sorted(out, key=lambda s: -s["end"])


def _history(samples, window):
    """Like groupPaces: preferably books with a real start date, the newest `window`"""
    real = [s for s in samples if s["real"]]
    return (real if len(real) >= MIN_SAMPLES else samples)[:window]


def draw(history, day, half_life, smooth, rng, draws=DRAWS):
    """Paces of `draws` imagined next books: a finished book drawn by weight (reading days × recency)"""
    solo = np.array([s["solo"] for s in history])
    weights = np.array([s["eff_days"] for s in history])
    if half_life:
        weights = weights * 0.5 ** (np.array([max(0, day - s["end"]) for s in history]) / half_life)
    weights = weights / weights.sum()
    paces = solo[rng.choice(len(solo), size=draws, p=weights)]
    if smooth and len(solo) > 1:
        logs = np.log(solo)
        bandwidth = 1.06 * float(np.std(logs)) * len(solo) ** (-1 / 5)   # Silverman's rule
        paces = paces * np.exp(rng.normal(0, bandwidth, size=draws))
    return paces


def app_range(history):
    """The app's range so far: (pace, low, high) like groupPaces in reading_forecast.js"""
    own = history[:APP_SAMPLE]
    pace = sum(s["pages"] for s in own) / sum(s["eff_days"] for s in own)
    ordered = sorted(own, key=lambda s: s["solo"])
    total = sum(s["eff_days"] for s in ordered)

    def quantile(q):
        seen = 0.0
        for s in ordered:
            seen += s["eff_days"]
            if seen >= q * total:
                return s["solo"]
        return ordered[-1]["solo"]

    return pace, min(pace, quantile(APP_SPREAD[0])), max(pace, quantile(APP_SPREAD[1]))


def _tests(samples):
    """Test books (newest first) with what was known when each was started"""
    tests = []
    pool = [s for s in samples if s["real"]]
    if len(pool) < MIN_TESTS:
        pool = samples
    for t in pool:
        before = [s for s in samples if s["end"] < t["start"]]
        if len(_history(before, APP_SAMPLE)) >= MIN_SAMPLES:
            tests.append((t, before))
        if len(tests) >= MAX_TESTS:
            break
    return tests


def _row(name, ranges, tests, **extra):
    inside = [lo <= t["solo"] <= hi for (lo, _, hi), (t, _) in zip(ranges, tests)]
    scores = [interval_score(np.log(lo), np.log(hi), np.log(t["solo"])) for (lo, _, hi), (t, _) in zip(ranges, tests)]
    widths = [hi / lo for lo, _, hi in ranges]
    return {"name": name, "tests": len(tests), "coverage": float(np.mean(inside)), "width": float(np.mean(widths)),
            "score": float(np.mean(scores)), **extra}


def calibrate(samples, rng):
    """All variants and the app's range on the test books → rows sorted by score (best first)"""
    tests = _tests(samples)
    if len(tests) < MIN_TESTS:
        return []
    rows = []
    for window in WINDOWS:
        for half_life in HALF_LIVES:
            for smooth in SMOOTH:
                ranges = []
                for t, before in tests:
                    paces = draw(_history(before, window), t["start"], half_life, smooth, rng, TEST_DRAWS)
                    ranges.append(tuple(float(v) for v in np.quantile(paces, QUANTILES)))
                rows.append(_row(method_name(window, half_life, smooth), ranges, tests,
                                 window=window, half_life=half_life, smooth=smooth))
    app = [app_range(_history(before, APP_SAMPLE)) for _, before in tests]
    rows.append(_row("Bisher in der App: langsames bis schnelles Viertel", [(lo, mid, hi) for mid, lo, hi in app], tests,
                     window=0, half_life=None, smooth=False))
    return sorted(rows, key=lambda r: r["score"])


def group_pace(samples, today):
    """One kind (book or audiobook) → dict or None (too few books)"""
    if len(_history(samples, APP_SAMPLE)) < MIN_SAMPLES:
        return None
    rows = calibrate(samples, np.random.default_rng(SEED))
    if not rows:
        return {"note": f"Zu wenige Bücher für die Kalibrierung (mindestens {MIN_TESTS} mit Vorgeschichte)."}
    mc = [r for r in rows if r["window"]]
    chosen = mc[0]
    paces = draw(_history(samples, chosen["window"]), _ordinal(today), chosen["half_life"], chosen["smooth"],
                 np.random.default_rng(SEED))
    low, mid, high = (float(v) for v in np.quantile(paces, QUANTILES))
    return {
        "method": chosen["name"], "window": chosen["window"], "half_life": chosen["half_life"], "smooth": chosen["smooth"],
        "p10": round(low, 2), "p50": round(mid, 2), "p90": round(high, 2),
        # the whole distribution as 1 %, 2 % … 99 % values: the app narrows it for a book you have been reading
        # for a while (paces at which you would already be finished drop out, stats/reading_forecast.js)
        "grid": [round(float(v), 2) for v in np.quantile(paces, np.arange(1, 100) / 100)],
        "coverage": round(chosen["coverage"], 3), "tests": chosen["tests"], "nominal": NOMINAL,
        "keep_app_range": not rows[0]["window"],
        "calibration": [{k: (round(v, 3) if isinstance(v, float) else v) for k, v in r.items()} for r in rows],
    }


def reading_pace(inp):
    """Pace range per kind for the books you are reading (engine input, python_input.mjs reading_samples)"""
    samples = _prepare(inp.get("reading_samples"))
    if not samples:
        return {"note": "Noch keine beendeten Bücher mit Seitenzahl und Datum."}
    groups = {}
    for group in ("book", "audio"):
        result = group_pace([s for s in samples if s["group"] == group], inp["today"])
        if result:
            groups[group] = result
    from entry_progress import entry_progress   # noqa: PLC0415 (entry_progress imports this file)
    try:   # how much your entered progress tells (sigma for the app's entryRange)
        entry = entry_progress(inp.get("progress_checkpoints"), samples, groups, inp["today"])
    except Exception as error:   # the pace range must not fail because of it
        entry = {"sigma": None, "error": f"{type(error).__name__}: {error}"[:200]}
    return {"today": inp["today"], "groups": groups, "entry": entry}


def report(r):
    """Lines for the Discord report"""
    if not r:
        return []
    if r.get("error") or r.get("note"):
        return [f"**Tempo-Spanne (Monte Carlo):** {r.get('error') or r.get('note')}", ""]
    c = lambda v, p=1: "–" if v is None else f"{v:.{p}f}".replace(".", ",")   # noqa: E731
    pct = lambda v: "–" if v is None else f"{round(v * 100)} %"   # noqa: E731
    rows = ["#### Gerade lese ich: Tempo-Spanne (Monte Carlo)", ""]
    for group, label in (("book", "Bücher"), ("audio", "Hörbücher")):
        g = (r.get("groups") or {}).get(group)
        if not g:
            continue
        if g.get("note"):
            rows += [f"**{label}:** {g['note']}", ""]
            continue
        rows += [f"**{label}:** {g['method']}: {c(g['p10'])} bis {c(g['p90'])} Seiten/Tag (Mitte {c(g['p50'])})."
                 + (" Im Test war die bisherige Spanne besser: sie bleibt." if g.get("keep_app_range") else ""), "",
                 f"Kalibrierung an {g['calibration'][0]['tests']} Büchern (nur mit den Büchern davor gerechnet):", "",
                 "| Rechnung | getroffen (Soll 80 %) | Ø schnell ÷ langsam | Wertung |", "|---|---|---|---|"]
        shown = g["calibration"][:8] + [row for row in g["calibration"][8:] if not row["window"]]
        for row in shown:
            chosen = (not row["window"]) if g.get("keep_app_range") else row["name"] == g["method"]
            rows.append(f"| {row['name']}{' ← gewählt' if chosen else ''} | {pct(row['coverage'])} | {c(row['width'])} | {c(row['score'], 2)} |")
        rows.append("")
    from entry_progress import report as entry_report   # noqa: PLC0415
    entry = r.get("entry") or {}
    rows += [f"**Eingetragener Lesestand:** Fehler: {entry['error']}", ""] if entry.get("error") else entry_report(entry)
    return rows
