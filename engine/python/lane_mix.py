"""How well each way to new books works for you: your own time-travel test, compared with the other profiles.

Used by the app: your own value when you have a time-travel test, otherwise the other profiles' value. The weighted
mix below is computed and checked in the report, but on real profiles it did not order the lanes better than the
own test (profiles read too differently), so it orders nothing (mix_all weighed=False).

Your own test alone is noisy when few of its suggestions were read later (one book turns 0× into 10×). The other
profiles together are steadier, but not about you. So every lane gets three numbers:

  own     = (liked hits + 0.5) ÷ (hits of chance + 0.5), from your time-travel test (time_travel.py), with a 90 %
            range from the number of hits (Poisson: on the log scale ±1.645 / √(hits + 0.5))
  group   = mean of the other profiles' own values on the log scale (each profile counts the same, you never
            count in your own group), with the range of that mean
  mixed   = weight × own + (1 − weight) × group (log scale), weight = how sure your own value is compared with
            how far profiles really differ: (spread + group uncertainty) ÷ (spread + group uncertainty + own uncertainty)
  spread  = how different profiles really are, measured over all lanes and profiles together: the variance of the
            profiles' values around each lane's mean, minus what their own uncertainty explains. One lane with two
            or three profiles cannot say that; all lanes together can (with few profiles a lane could look alike by chance).

Without an own test the lane takes the group value; without other profiles only your own. The half hit keeps 0 of
30 from meaning "useless" when the range says "seen too little".

check() measures whether this is worth it: the first half of each profile's cut-off dates orders the lanes (own,
group or mixed), the second half shows which order hit better (rank correlation).
"""

import math

import numpy as np

Z90 = 1.645
PRIOR_HIT = 0.5     # half a hit in front of every count
SPREAD_MIN = 0.3    # profiles differ at least this much on the log scale (≈ ±35 %), even when the data say less


def own(time_travel, cuts=None):
    """Time-travel result → {lane name: {"log", "se", "hits", "expected"}}; cuts = only these cut-off indexes"""
    out = {}
    for m in (time_travel or {}).get("methods") or []:
        rows = [c for c in m.get("cuts") or [] if cuts is None or c[0] in cuts]
        if m["name"].startswith("Zufall") or not rows:
            continue
        hits = sum(c[1] for c in rows)
        expected = sum(c[2] for c in rows)
        out[m["name"]] = {"log": math.log((hits + PRIOR_HIT) / (expected + PRIOR_HIT)),
                          "se": 1 / math.sqrt(hits + PRIOR_HIT), "hits": hits, "expected": round(expected, 2)}
    return out


def spread(owns):
    """[own() of all profiles] → how far profiles' true values differ (log scale), pooled over all lanes"""
    squares, degrees, noise = 0.0, 0, []
    for name in {n for o in owns for n in o}:
        values = [o[name] for o in owns if name in o]
        if len(values) < 2:
            continue
        logs = np.array([v["log"] for v in values])
        squares += float(((logs - logs.mean()) ** 2).sum())
        degrees += len(values) - 1
        noise += [v["se"] ** 2 for v in values]
    if not degrees:
        return SPREAD_MIN
    return max(SPREAD_MIN, math.sqrt(max(0.0, squares / degrees - float(np.mean(noise)))))


def group(others, between=SPREAD_MIN):
    """[own() of the other profiles], spread() → {lane: {"log", "se", "spread", "profiles"}}"""
    names = {n for o in others for n in o}
    out = {}
    for name in names:
        values = [o[name] for o in others if name in o]
        logs = np.array([v["log"] for v in values])
        ses = np.array([v["se"] for v in values])
        n = len(values)
        out[name] = {"log": float(logs.mean()), "se": math.sqrt(float((ses ** 2).sum()) / n ** 2 + between ** 2 / n),
                     "spread": between, "profiles": n}
    return out


def mix(mine, theirs):
    """own() and group() of one profile → {lane: {factor, own, own_low, own_high, group, group_low, group_high, weight}}"""
    out = {}
    for name in set(mine) | set(theirs):
        o, g = mine.get(name), theirs.get(name)
        if o and g:
            prior = g["spread"] ** 2 + g["se"] ** 2
            weight = prior / (prior + o["se"] ** 2)
        else:
            weight = 1.0 if o else 0.0
        log = weight * (o["log"] if o else 0.0) + (1 - weight) * (g["log"] if g else 0.0)
        e = {"factor": round(math.exp(log), 2), "weight": round(weight, 2)}
        if o:
            e.update(own=round(math.exp(o["log"]), 2), own_low=round(math.exp(o["log"] - Z90 * o["se"]), 2),
                     own_high=round(math.exp(o["log"] + Z90 * o["se"]), 2), hits=o["hits"])
        if g:
            e.update(group=round(math.exp(g["log"]), 2), group_low=round(math.exp(g["log"] - Z90 * g["se"]), 2),
                     group_high=round(math.exp(g["log"] + Z90 * g["se"]), 2), profiles=g["profiles"],
                     between=round(g["spread"], 2))
        out[name] = e
    return out


def mix_all(tests, weighed=False):
    """{profile: time-travel result} → {profile: mix()}, every profile against all the others.
    weighed=False (since the check on real profiles): a profile with its own test uses only that (the others are
    shown for comparison); the others' value orders the lanes only for profiles without a test of their own."""
    owns = {p: own(t) for p, t in tests.items()}
    between = spread([o for o in owns.values() if o])
    out = {}
    for p in tests:
        theirs = group([o for q, o in owns.items() if q != p and o], between)
        m = mix(owns[p], theirs)
        if not weighed and owns[p]:
            for e in m.values():
                if "own" in e:
                    e.update(factor=e["own"], weight=1.0)
                else:   # your test does not have this lane: nothing measured
                    e.update(factor=None, weight=0.0)
        out[p] = m
    return out


def _halves(time_travel):
    n = len((time_travel or {}).get("cutoffs") or [])
    return (set(range(n // 2)), set(range(n // 2, n))) if n >= 4 else None


def _rank_correlation(a, b):
    if len(a) < 4:
        return None
    ra, rb = np.argsort(np.argsort(a)), np.argsort(np.argsort(b))
    if ra.std() == 0 or rb.std() == 0:
        return None
    return float(np.corrcoef(ra, rb)[0, 1])


def check(tests):
    """{profile: time-travel result} → {profile: {"own", "group", "mixed"}}: how well the order from the first half
    of the cut-off dates matches the second half (rank correlation, 1 = same order). Profiles with a test only."""
    halves = {p: _halves(t) for p, t in tests.items()}
    first = {p: own(t, h[0]) if h else {} for (p, t), h in zip(tests.items(), halves.values())}
    between = spread([o for o in first.values() if o])
    out = {}
    for p, t in tests.items():
        if not halves[p]:
            continue
        later = own(t, halves[p][1])
        theirs = group([o for q, o in first.items() if q != p and o], between)
        mixed = mix(first[p], theirs)
        names = [n for n in later if n in first[p] and n in theirs]
        target = [later[n]["log"] for n in names]
        scores = {"own": _rank_correlation([first[p][n]["log"] for n in names], target),
                  "group": _rank_correlation([theirs[n]["log"] for n in names], target),
                  "mixed": _rank_correlation([math.log(mixed[n]["factor"]) for n in names], target)}
        if any(v is not None for v in scores.values()):
            out[p] = {k: (round(v, 2) if v is not None else None) for k, v in scores.items()} | {"lanes": len(names)}
    return out


def _x(v):
    return f"{v:.1f}×".replace(".", ",")


def report(mixed, checked=None):
    """Report rows for one profile: own value with range, group, weight, mixed"""
    if not mixed:
        return []
    rows = ["**Eigene Messung und andere Profile** (die App ordnet nach deiner Messung, ohne eigenen Test nach den anderen):", "",
            "| Weg | eigene Messung (90 %) | andere Profile (90 %) | eigene zählt | App |", "|---|---|---|---|---|"]
    for name, e in sorted(mixed.items(), key=lambda kv: -(kv[1]["factor"] or 0)):
        mine = f"{_x(e['own'])} ({_x(e['own_low'])}–{_x(e['own_high'])}, {e['hits']} gemocht)" if "own" in e else "–"
        theirs = f"{_x(e['group'])} ({_x(e['group_low'])}–{_x(e['group_high'])}, {e['profiles']} Profile)" if "group" in e else "–"
        rows.append(f"| {name} | {mine} | {theirs} | {round(e['weight'] * 100)} % | {_x(e['factor']) if e['factor'] else '–'} |")
    between = next((e["between"] for e in mixed.values() if "between" in e), None)
    if between is not None:
        rows += ["", f"Wie verschieden die Profile sind (aus allen Wegen zusammen gemessen): typisch Faktor "
                     f"{math.exp(between):.1f} nach oben oder unten.".replace(".", ",", 1)]
    if checked:
        word = lambda v: "–" if v is None else f"{v:.2f}".replace(".", ",")
        rows += ["", f"Prüfung (erste Hälfte der Zeitpunkte ordnet die Wege, die zweite zeigt, welche Reihenfolge stimmte; "
                     f"1 = genau gleich, 0 = Zufall; {checked['lanes']} Wege): nur eigene {word(checked['own'])} · "
                     f"nur andere Profile {word(checked['group'])} · gewichtet {word(checked['mixed'])}"]
    return rows + [""]
