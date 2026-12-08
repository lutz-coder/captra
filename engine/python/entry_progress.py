"""How much does your entered progress tell? (since 4.12)

The app (public/js/stats/reading_forecast.js, 6.) takes your last entry as where you are and uses its pace (pages ÷
reading days until the entry) to pick the part of your pace distribution the book runs on: every pace gets the weight of
a log-normal bell around your entry's pace, sigma ÷ √(reading days) wide. Small sigma: your entry decides almost alone.
Large sigma: the book reads like an average book of yours.

Here the engine measures which sigma fits YOUR entries: from an earlier entry it predicts a later one (or the finishing
day of a finished book, where you had read all pages), each time only with the books you had finished before that book
started. Error = predicted minus real pages, as a share of the book. Also in the table:
  - "4.7: Eintrag als Mindestwert": the old way (entry only dropped the slow paces). Its bias shows how far it ran ahead.
  - "ohne Eintrag": the forecast from the start alone (what the app shows as "erwartet").
The sigma with the smallest average error goes to the app (and to the year forecast, forecast_open.py). With too few
pairs the default stays. Since 4.12.2 also a factor for the pace after the entry (×1 … ×1,5): if you read faster
later in a book than up to your entry, a factor above 1 fits better; ×1 changes nothing.
"""

import numpy as np

from reading_pace import _history, _ordinal, draw

SIGMAS = (0.1, 0.3, 0.5, 0.8, 1.2, 2.0, 5.0)
FACTORS = (1.0, 1.1, 1.2, 1.3, 1.5)   # pace after the entry × factor (4.12.2: the report showed -13 %, faster later on)
DEFAULT_SIGMA = 0.8          # like ENTRY_SIGMA in reading_forecast.js
DEFAULT_FACTOR = 1.0         # like ENTRY_FACTOR
NEARLY_DONE = 0.05           # like reading_forecast.js
MIN_KEPT = 10                # like reading_forecast.js
MIN_PAIRS = 6
DRAWS = 2000
GRID = np.arange(1, 100) / 100
DEFAULT_CONFIG = {"window": 20, "half_life": None, "smooth": True}
SEED = 20261208


def weighted_mid(grid, cap, pace, days, sigma):
    """Middle of the grid below cap, weighted by the bell around `pace` (like entryRange in reading_forecast.js).
    Without an entry: the plain median. None if fewer than MIN_KEPT values are left."""
    kept = grid[(grid > 0) & (grid < cap)]
    if len(kept) < MIN_KEPT:
        return None
    if not (pace > 0 and days > 0 and sigma):
        return float(np.quantile(kept, 0.5))
    width = sigma / np.sqrt(days)
    logs = -((np.log(kept) - np.log(pace)) ** 2) / (2 * width * width)
    weights = np.exp(logs - logs.max())
    seen = np.cumsum(weights)
    return float(kept[np.searchsorted(seen, 0.5 * seen[-1] - 1e-12)])


def old_mid(grid, cap, floor):
    """4.7: the entry only as "at least" (conditionalRange with a floor)"""
    kept = grid[(grid < cap) & (grid >= floor)]
    if len(kept) < MIN_KEPT:
        return floor if 0 < floor < cap else None
    return float(np.quantile(kept, 0.5))


def _comma(v):
    return f"{v:g}".replace(".", ",")


def _methods():
    return ([("4.7: Eintrag als Mindestwert", "old"), ("ohne Eintrag (= „erwartet“)", "prior")]
            + [(f"Eintrag als Stand, Breite {_comma(s)}" + (f", Tempo danach ×{_comma(f)}" if f != 1 else ""), (s, f))
               for s in SIGMAS for f in FACTORS])


def predict(kind, grid, pages, units_i, read_i, units_j):
    """Pages read at units_j, predicted at the earlier entry (units_i, read_i)"""
    nearly = pages * (1 - NEARLY_DONE)
    if kind == "old":
        mid = old_mid(grid, nearly / units_i, read_i / units_i)
        pred = nearly if mid is None else max(mid * units_j, read_i)
    elif kind == "prior":
        mid = weighted_mid(grid, nearly / units_i, 0, 0, None)
        pred = nearly if mid is None else mid * units_j
    else:
        sigma, factor = kind
        mid = weighted_mid(grid, np.inf, read_i / units_i, units_i, sigma)
        pred = read_i + factor * mid * (units_j - units_i)
    return min(pred, pages)


def entry_progress(checkpoints, samples, groups, today):
    """checkpoints: python_input.mjs progress_checkpoints, samples: reading_pace._prepare, groups: reading_pace groups
    → {sigma, pairs, books, rows} (rows sorted by error, best first) or {sigma, note}"""
    rng = np.random.default_rng(SEED)
    errors = {name: [] for name, _ in _methods()}
    weights = []
    books = 0
    for c in checkpoints or []:
        start, pages = _ordinal(c.get("start")), float(c.get("pages") or 0)
        points = sorted((float(u), float(r)) for u, r in c.get("points") or [] if u is not None and r is not None)
        group = c.get("group") or "book"
        if start is None or pages <= 0 or start > _ordinal(today):
            continue
        before = [s for s in samples if s["group"] == group and s["end"] < start] or [s for s in samples if s["end"] < start]
        g = groups.get(group) or {}
        config = {k: g[k] for k in DEFAULT_CONFIG} if g.get("window") else DEFAULT_CONFIG
        history = _history(before, config["window"])
        if len(history) < 3:
            continue
        grid = np.quantile(draw(history, start, config["half_life"], config["smooth"], rng, DRAWS), GRID)
        pairs = [(a, b) for i, a in enumerate(points) for b in points[i + 1:]
                 if a[0] > 0 and 0 < a[1] < pages * (1 - NEARLY_DONE) and b[0] > a[0]]
        if not pairs:
            continue
        books += 1
        for (units_i, read_i), (units_j, read_j) in pairs:
            weights.append(1 / len(pairs))   # every book counts the same, however often you entered
            for name, kind in _methods():
                errors[name].append((predict(kind, grid, pages, units_i, read_i, units_j) - read_j) / pages)
    n = len(weights)
    if n < MIN_PAIRS:
        return {"sigma": DEFAULT_SIGMA, "factor": DEFAULT_FACTOR, "pairs": n, "books": books,
                "note": f"Zu wenige Einträge für den Test ({n} Paare, mindestens {MIN_PAIRS}): Breite {DEFAULT_SIGMA:g} bleibt."}
    w = np.array(weights)
    rows = []
    for name, kind in _methods():
        e = np.array(errors[name])
        sigma, factor = kind if isinstance(kind, tuple) else (None, None)
        rows.append({"name": name, "sigma": sigma, "factor": factor,
                     "error": float(np.average(np.abs(e), weights=w)), "bias": float(np.average(e, weights=w))})
    rows.sort(key=lambda r: r["error"])
    best = next(r for r in rows if r["sigma"] is not None)
    # the table: the comparisons, every width at its best factor's neighbour ×1, and every factor at the chosen width
    shown = [r for r in rows if r["sigma"] is None or r["factor"] == 1 or r["sigma"] == best["sigma"]]
    return {"sigma": best["sigma"], "factor": best["factor"], "pairs": n, "books": books,
            "rows": [{k: (round(v, 4) if isinstance(v, float) else v) for k, v in r.items()} for r in shown]}


def report(e):
    """Lines for the Discord report"""
    if not e:
        return []
    if e.get("note"):
        return [f"**Eingetragener Lesestand:** {e['note']}", ""]
    pct = lambda v: f"{round(v * 100):+d} %".replace("+0 %", "0 %")   # noqa: E731
    rows = ["#### Gerade lese ich: Was dein eingetragener Lesestand sagt", "",
            f"Test an {e['pairs']} Paaren aus {e['books']} Büchern: aus einem Eintrag den nächsten (oder den Fertig-Tag) vorhergesagt. "
            f"Gewählt: Breite {_comma(e['sigma'])}, Tempo nach dem Eintrag ×{_comma(e.get('factor') or 1)}.", "",
            "| Rechnung | Ø daneben (Anteil des Buchs) | Tendenz (+ = Prognose zu weit) |", "|---|---|---|"]
    for r in e["rows"]:
        chosen = " ← gewählt" if r["sigma"] == e["sigma"] and r.get("factor") == e.get("factor") else ""
        rows.append(f"| {r['name']}{chosen} | {round(r['error'] * 100)} % | {pct(r['bias'])} |")
    rows.append("")
    return rows
