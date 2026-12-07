"""How many books by New Year's Eve, as a distribution (Monte Carlo), and how reliable that is (calibration).

The app's forecast (public/js/stats/forecast.js) takes one pace and puts a range around it: the 10 % and 90 % value
of its past errors. Here the engine plays the rest of the year through many times instead:

  1. Monte Carlo: for the days until New Year's Eve, draw stretches of real reading days from your past (recent ones
     more often) and count the books. 4000 draws give a distribution: p10, p50, p90 and the chance for your goal.
     Stretches (blocks) instead of single days, because reading days hang together: an audiobook week, a break,
     a holiday. Single days drawn independently forget that and make the range too narrow.
  2. Calibration: is an "80 % range" really right 8 times out of 10? The engine goes back to weekly points in your
     past, knows only the days before, computes the range for the same number of days as now, and checks whether
     what you really read afterwards lay inside. Like calibrating a measuring device against known reference values.
  3. Since 4.7 also with the books you are reading now (forecast_open.py): open books with their own pace, plus only
     the books started and finished within a past stretch. It takes part in the calibration like the others.
  4. Choice: every variant (block length × weighting) and the app's old error range are scored with the interval
     score (width of the range plus a penalty for every book outside of it; Gneiting & Raftery 2007). The best one
     goes to the app; if the app's old range wins, it stays and the Monte Carlo only gives the chance for the goal.
     Coverage is reported next to it, so you can see whether it is honest.

The test points overlap (each one looks a few weeks ahead), so the coverage is a rough value, not an exact one.
"""

from datetime import date

import numpy as np

from forecast_open import calibrate_open, pace_config, simulate_open

DRAWS = 4000
QUANTILES = (0.1, 0.5, 0.9)      # the range is 10 % to 90 %: nominally 80 % of the outcomes inside
NOMINAL = QUANTILES[2] - QUANTILES[0]
BLOCKS = (1, 7, 28)              # single days, weeks, four weeks
HALF_LIVES = (60, 180, None)     # recency weighting of the drawn stretches in days (None = all days equal)
APP_HALF_LIVES = (7, 14, 30, 60, 90, 180, 365)   # like forecast.js HALF_LIVES
STEP_DAYS = 7
MAX_TESTS = 52                   # one year of weekly test points
MIN_HISTORY = 90                 # a test point needs this many days before it
MIN_TESTS = 8
MIN_HORIZON, MAX_HORIZON = 14, 180
SEED = 20261206                  # same draws every night: the range does not wobble without a reason


def _ordinal(text):
    try:
        return date.fromisoformat(str(text)[:10]).toordinal()
    except ValueError:
        return None


def daily_counts(books, today):
    """Books finished per day, from the first finished book up to today. → (first day as ordinal, counts) or None"""
    end = _ordinal(today)
    days = [d for d in (_ordinal(b.get("date_read")) for b in books if b.get("shelf") == "read" and b.get("date_read")) if d and d <= end]
    if not days or end is None:
        return None
    first = min(days)
    counts = np.zeros(end - first + 1)
    for d in days:
        counts[d - first] += 1
    return first, counts


def method_name(block, half_life):
    stretch = {1: "einzelne Tage", 7: "Wochen", 28: "4-Wochen-Blöcke"}.get(block, f"{block}-Tage-Blöcke")
    weight = f"Halbwertszeit {half_life} Tage" if half_life else "alle Tage gleich"
    return f"Monte Carlo, {stretch}, {weight}"


def simulate(history, horizon, block, half_life, rng, draws=DRAWS):
    """history: counts per day (oldest first) → books in the next `horizon` days, `draws` times"""
    n = len(history)
    block = max(1, min(block, n))
    starts = np.arange(n - block + 1)
    age = (n - block) - starts                       # days between the end of the stretch and today
    weights = np.ones(len(starts)) if not half_life else 0.5 ** (age / half_life)
    weights /= weights.sum()
    sums = np.convolve(history, np.ones(block), "valid")   # books per stretch
    whole, rest = divmod(horizon, block)
    total = np.zeros(draws)
    if whole:
        total += sums[rng.choice(len(starts), size=(draws, whole), p=weights)].sum(axis=1)
    if rest:   # the last stretch only partly: its first `rest` days
        partial = np.convolve(history, np.ones(rest), "valid")[:len(starts)]
        total += partial[rng.choice(len(starts), size=draws, p=weights)]
    return total


def _rate(history, half_life):
    """Weighted books per day (like rateAt in forecast.js)"""
    w = 0.5 ** (np.arange(len(history))[::-1] / half_life)
    return float((history * w).sum() / w.sum())


def interval_score(low, high, actual, alpha=1 - NOMINAL):
    """Width plus 2/alpha times every book outside the range. Smaller is better; rewards honest, narrow ranges."""
    return (high - low) + (2 / alpha) * max(0.0, low - actual) + (2 / alpha) * max(0.0, actual - high)


def _cutoffs(n, horizon):
    """Test points (index of the last known day), newest first, each with `horizon` known days after it"""
    points = []
    t = n - 1 - horizon
    while t >= MIN_HISTORY and len(points) < MAX_TESTS:
        points.append(t)
        t -= STEP_DAYS
    return points


def _app_errors(counts, horizon, cut):
    """The app's error range as it would have been at `cut`: errors of earlier test points whose result was known
    by then, for the half-life that was best so far. → (rate, [misses]) or None"""
    earlier = [t for t in range(cut - horizon, MIN_HISTORY - 1, -STEP_DAYS)][:MAX_TESTS]
    if len(earlier) < MIN_TESTS:
        return None
    best = None
    for h in APP_HALF_LIVES:
        misses = [counts[t + 1:t + 1 + horizon].sum() - _rate(counts[:t + 1], h) * horizon for t in earlier]
        error = float(np.mean(np.abs(misses)))
        if best is None or error < best[0]:
            best = (error, h, misses)
    return _rate(counts[:cut + 1], best[1]), best[2]


def calibrate(counts, horizon, rng):
    """All variants at all test points. → [{name, block, half_life, tests, coverage, width, score, error}]"""
    cuts = _cutoffs(len(counts), horizon)
    if len(cuts) < MIN_TESTS:
        return []
    rows = []
    for block in BLOCKS:
        for half_life in HALF_LIVES:
            inside, widths, scores, errors = [], [], [], []
            for t in cuts:
                sims = simulate(counts[:t + 1], horizon, block, half_life, rng, draws=1000)
                low, mid, high = np.quantile(sims, QUANTILES)
                actual = counts[t + 1:t + 1 + horizon].sum()
                inside.append(low <= actual <= high)
                widths.append(high - low)
                scores.append(interval_score(low, high, actual))
                errors.append(abs(mid - actual))
            rows.append({"name": method_name(block, half_life), "block": block, "half_life": half_life, "tests": len(cuts),
                         "coverage": float(np.mean(inside)), "width": float(np.mean(widths)),
                         "score": float(np.mean(scores)), "error": float(np.mean(errors))})
    # for comparison: the app's range so far (pace × days, plus the 10 %/90 % value of its past errors)
    inside, widths, scores, errors = [], [], [], []
    for t in cuts:
        app = _app_errors(counts, horizon, t)
        if not app:
            continue
        rate, misses = app
        mid = rate * horizon
        low, high = max(0.0, mid + np.quantile(misses, QUANTILES[0])), max(0.0, mid + np.quantile(misses, QUANTILES[2]))
        actual = counts[t + 1:t + 1 + horizon].sum()
        inside.append(low <= actual <= high)
        widths.append(high - low)
        scores.append(interval_score(low, high, actual))
        errors.append(abs(mid - actual))
    if len(inside) >= MIN_TESTS:
        rows.append({"name": "Bisher in der App: Tempo + Spanne aus alten Fehlern", "block": 0, "half_life": None, "tests": len(inside),
                     "coverage": float(np.mean(inside)), "width": float(np.mean(widths)),
                     "score": float(np.mean(scores)), "error": float(np.mean(errors))})
    return sorted(rows, key=lambda r: r["score"])


def year_forecast(inp, goal=0, reading=None):
    """The forecast until New Year's Eve for one profile (engine input, python_input.mjs) → dict or {"note": …}
    reading: reading_pace.py's result (its chosen pace variant draws the paces of the open books)"""
    today = inp["today"]
    series = daily_counts(inp["books"], today)
    if not series:
        return {"note": "Noch keine gelesenen Bücher mit Datum."}
    first, counts = series
    end_of_year = date(int(today[:4]), 12, 31).toordinal()
    days_left = end_of_year - _ordinal(today)
    done = int(sum(1 for b in inp["books"] if b.get("shelf") == "read" and str(b.get("date_read") or "")[:4] == today[:4]
                   and str(b.get("date_read")) <= today))
    if days_left <= 0:
        return {"note": "Das Jahr ist zu Ende.", "today": today, "done": done}
    horizon = min(MAX_HORIZON, max(MIN_HORIZON, days_left))
    rng = np.random.default_rng(SEED)
    tests = calibrate(counts, horizon, rng)
    config = pace_config(reading)
    if tests:   # the variants with the books you are reading (forecast_open.py), at the same test points
        tests = sorted(tests + calibrate_open(inp, counts, first, horizon, _cutoffs(len(counts), horizon), config, rng), key=lambda r: r["score"])
    mc = [r for r in tests if r["block"]]
    chosen = mc[0] if mc else {"name": method_name(7, 180), "block": 7, "half_life": 180, "tests": 0}
    # was the app's own range better in the test? Then it stays; the Monte Carlo only gives the chance for the goal
    keep_app = bool(tests) and not tests[0]["block"]
    open_now = 0
    if chosen.get("open"):
        sims, open_now = simulate_open(inp, counts, first, days_left, chosen["half_life"], config, np.random.default_rng(SEED), DRAWS)
    else:
        sims = simulate(counts, days_left, chosen["block"], chosen["half_life"], np.random.default_rng(SEED))
    low, mid, high = (float(v) for v in np.quantile(sims, QUANTILES))
    more = np.rint(sims).astype(int)
    histogram = np.bincount(more) / len(more)   # chance for 0, 1, 2 … more books
    result = {
        "today": today, "days_left": days_left, "horizon": horizon, "done": done,
        "method": chosen["name"], "block": chosen["block"], "half_life": chosen["half_life"],
        "p10": round(low, 1), "p50": round(mid, 1), "p90": round(high, 1),
        "histogram": [round(float(p), 4) for p in histogram],
        "coverage": chosen.get("coverage"), "tests": chosen.get("tests", 0), "nominal": NOMINAL, "keep_app_range": keep_app,
        "with_open": bool(chosen.get("open")), "open_now": open_now,
        "calibration": [{k: (round(v, 3) if isinstance(v, float) else v) for k, v in r.items()} for r in tests],
    }
    if goal:
        result["goal"] = goal
        result["goal_chance"] = round(float(np.mean(done + sims >= goal - 0.5)), 3)
    return result


def report(f):
    """Lines for the Discord report"""
    if not f:
        return []
    if f.get("error"):
        return [f"**Prognose (Monte Carlo):** Fehler: {f['error']}", ""]
    if f.get("note"):
        return [f"**Prognose (Monte Carlo):** {f['note']}", ""]
    c = lambda v, p=1: "–" if v is None else f"{v:.{p}f}".replace(".", ",")   # noqa: E731
    pct = lambda v: "–" if v is None else f"{round(v * 100)} %"   # noqa: E731
    rows = ["#### Prognose bis Silvester (Monte Carlo)", "",
            f"{f['done']} gelesen, noch {f['days_left']} Tage. {f['method']}: noch {c(f['p10'], 0)} bis {c(f['p90'], 0)} Bücher "
            f"(Mitte {c(f['p50'], 0)}), also {f['done'] + round(f['p10'])}–{f['done'] + round(f['p90'])} bis Silvester."
            + (f" Mit {f['open_now']} angefangenen Büchern, jedes mit eigenem Tempo." if f.get("with_open") else "")
            + (" Im Test war die bisherige Spanne der App besser: sie bleibt, Monte Carlo gibt nur die Chance fürs Ziel." if f.get("keep_app_range") else "")
            + (f" Ziel {f['goal']} erreicht in {pct(f.get('goal_chance'))} der Durchläufe." if f.get("goal") else ""), ""]
    if f.get("calibration"):
        rows += [f"**Kalibrierung** ({f['calibration'][0]['tests']} Zeitpunkte, je {f['horizon']} Tage vorausgerechnet): "
                 f"Wie oft lag das echte Ergebnis in der 80-%-Spanne? Gewählt wird die kleinste Bewertung "
                 "(Breite plus Strafe für jedes Buch außerhalb).", "",
                 "| Rechnung | getroffen (Soll 80 %) | Ø Breite | Ø daneben (Mitte) | Bewertung |", "|---|---|---|---|---|"]
        for r in f["calibration"]:
            chosen = r["name"] == f["method"] and not f.get("keep_app_range") or (not r["block"] and f.get("keep_app_range"))
            mark = " ← gewählt" if chosen else ""
            rows.append(f"| {r['name']}{mark} | {pct(r['coverage'])} | {c(r['width'])} | {c(r['error'])} | {c(r['score'])} |")
        rows.append("")
    return rows
