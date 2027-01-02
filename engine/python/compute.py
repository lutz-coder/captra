"""Python engine: estimate stars and rate suggestions, with scikit-learn.

Runs on GitHub right after the JavaScript engine (.github/workflows/engine.yml), which wrote one file per profile
(engine/python_input.mjs) with your books, the book DNA, Hardcover and all candidates.

Per profile:
  1. build features (features.py)
  2. look-back test: learn all models with the older 80 %, check on the newest 20 % (models.py)
  3. compute the lanes, wish list, "Passt das zu dir?" and reading profile (lanes.py) and save them in D1

JavaScript only prepares the books (compute.mjs, python_input.mjs); the app only displays.
The results go into the check report (check_report.py).

Usage:  python engine/python/compute.py <folder with the input files>
"""

import json
import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from features import rated_books_table, table  # noqa: E402
from analysis import analyze, choose_by_order  # noqa: E402
from content import WITHOUT_TEXT, fetch as fetch_content  # noqa: E402
import lane_mix  # noqa: E402
from time_travel import time_travel  # noqa: E402
from weights import weights  # noqa: E402
from patterns import buttons, mood, tempo  # noqa: E402
from spotify import check_saved as spotify_check, apply as spotify_apply  # noqa: E402
from lanes import save as save_lanes, lanes as compute_lanes, start_lanes, START_PROFILE, PER_LANE  # noqa: E402
from people import fetch as fetch_people, discover, hardcover_ids  # noqa: E402
from connection import ReadLimitReached, d1, d1_ready  # noqa: E402
import check_report  # noqa: E402
import weather  # noqa: E402
from report import public_log, write_facts, write_report  # noqa: E402
from models import backtest, best_model, final  # noqa: E402
from forecast import year_forecast  # noqa: E402
from reading_pace import reading_pace  # noqa: E402

def compute_profile(inp, content=None, people=None):
    X, y, books, _, _ = table(inp, content, people)
    ids = [b["id"] for b in books]
    result = {"profile": inp["profile"], "today": inp["today"], "books": len(books), "features": list(X.columns),
                "people": X.attrs.get("people")}
    if len(books) < 30:
        result["note"] = "Zu wenige bewertete Bücher mit Buch-DNA für eine Schätzung."
        return result
    # look-back test: the newest 20 % (books are sorted by date)
    tests = backtest(X, y, ids, ids[int(len(ids) * 0.8):])
    by_error = best_model([t for t in tests if not t["name"].startswith("Durchschnitt")] or tests)
    # since 4.6.1: the model that SORTS best wins (the estimate sorts suggestions), the error only as a fallback
    rows, by_order = None, None
    try:
        by_order, rows = choose_by_order(X, y)
    except Exception as error:
        result["order_error"] = f"{type(error).__name__}: {error}"[:200]
    name = by_order or by_error
    result["chosen_by"] = "order" if by_order else "error"
    _, params = final(name, X, y)
    result.update({"model": name, "params": params})
    # what the estimate can really do (five tiers, order, features)
    try:   # an error in the analysis must not hide the rest (Leute wie du, content)
        result["analysis"] = analyze(X, y, books, name, params, rows)
    except Exception as error:
        result["analyse_fehler"] = f"{type(error).__name__}: {error}"[:300]
    return result


SPOTIFY_PER_LANE = PER_LANE   # every book a lane shows is checked on Spotify (remembered for 30 days)


def rated_books(e):
    return sum(1 for b in e["books"] if b.get("stars") is not None)


def friends_of(inp, inputs):
    """The profiles this one follows, with enough ratings (an input without the list: all the others)."""
    follows = inp.get("following")
    return [f for f in inputs if f is not inp and rated_books(f) >= 20 and (follows is None or f["profile"] in follows)]


def main(folder):
    results = []
    inputs = [json.loads(d.read_text()) for d in sorted(Path(folder).glob("*.json"))] if Path(folder).exists() else []
    if not inputs:   # the safety net computed nothing
        public_log("No input files, nothing to compute.")
        return results
    # content fingerprints for all books of all profiles at once (content.py)
    all_items = [b for e in inputs for b in e["books"] + e["candidates"] if b.get("key")]
    try:
        content, pending, problem = fetch_content(all_items)
    except Exception as error:
        public_log("Content fingerprints failed (details in the Discord report).")
        content, pending, problem = {}, None, str(error)[:300]
    # "Leute wie du" (takes ~20 minutes) only on request (ENGINE_PEOPLE=1) and only for the largest profile:
    # in the test it barely helped (1.1× better than chance), it costs 20 minutes of Hardcover requests every
    # night, and whether Hardcover allows using other people's ratings is unclear.
    largest = max(inputs, key=rated_books)["profile"] if inputs and os.environ.get("ENGINE_PEOPLE") == "1" else None
    weather_budget = {"left": weather.MONTHS_PER_RUN}   # Open-Meteo months for all profiles together

    # First every profile's time-travel test: each lane's value is weighed against the other profiles (lane_mix.py)
    people_of, tests = {}, {}
    for inp in inputs:
        # other people's ratings of your books (only in memory, people.py), also for the candidates,
        # plus "Das lieben Leute wie du"
        people, people_info = None, None
        rated = [b for b in inp["books"] if b.get("stars") is not None]
        if len(rated) >= 30 and inp["profile"] == largest:
            try:
                # all your books (unread ones too), so the time-travel test is fair
                people, people_info = fetch_people(hardcover_ids(rated + inp["books"] + inp["candidates"]))
            except Exception as error:
                people_info = {"error": str(error)[:200]}
        people_of[inp["profile"]] = (people, people_info)
        try:
            tests[inp["profile"]] = time_travel(inp, content, people, friends_of(inp, inputs))
            if "error" not in tests[inp["profile"]]:
                # measured weights for "close to your favourites" and the classics (weights.py), used in the lanes
                tests[inp["profile"]]["weights"] = weights(inp, content, tests[inp["profile"]].get("order"))
        except Exception as error:
            tests[inp["profile"]] = {"error": f"{type(error).__name__}: {error}"[:300]}
    try:
        mixed, checked = lane_mix.mix_all(tests), lane_mix.check(tests)
    except Exception as error:
        public_log(f"Lane weighing failed: {type(error).__name__}")
        mixed, checked = {}, {}
    for inp in inputs:
        friends = friends_of(inp, inputs)
        try:
            people, people_info = people_of[inp["profile"]]
            discovered = []
            result = compute_profile(inp, content, people)
            if people:
                try:
                    discovered = discover(rated_books_table(inp), inp["candidates"], people)
                except Exception as error:
                    people_info["error"] = f"Entdecken: {str(error)[:160]}"
            result["leute_abruf"], result["discovered"] = people_info, discovered
            result["patterns"] = {}
            for name, calculation in (("mood", mood), ("tempo", tempo), ("buttons", buttons)):
                try:
                    result["patterns"][name] = calculation(inp)
                except Exception as error:
                    result["patterns"][name] = {"error": f"{type(error).__name__}: {error}"[:200]}
            try:   # weather, daylight and places against your pages per day (weather.py), only in the report
                result["weather"] = weather.run(d1, inp, budget=weather_budget) if d1_ready() else None
            except Exception as error:
                result["weather"] = {"error": f"{type(error).__name__}: {error}"[:200]}
            result["time_travel"] = tests[inp["profile"]]   # computed above, with every profile's
            result["lane_mix"] = mixed.get(inp["profile"])
            result["lane_check"] = checked.get(inp["profile"])
            try:   # the lanes (lanes.py), sorted by tonight's time-travel test weighed with the other profiles
                result["lanes"] = compute_lanes(inp, content, friends, result.get("time_travel"), result["lane_mix"])
            except Exception as error:
                result["lanes"] = {"error": f"{type(error).__name__}: {error}"[:300]}
            try:   # are the suggestions on Spotify? (spotify.py, free albums only)
                lanes_list = [b for w in (result.get("lanes") or {}).get("lanes") or [] for b in w["books"][:SPOTIFY_PER_LANE]]
                # your list (wish list + saved) also shows what is on Spotify
                saved_list = ((result.get("lanes") or {}).get("stack") or {}).get("all_items") or []
                items = lanes_list + saved_list + (result.get("discovered") or [])
                for b in items:
                    b.setdefault("key", b.get("title", ""))
                hits = spotify_check(items, d1)
                if hits is not None:
                    for b, t in zip(items, hits):
                        spotify_apply(b, t)
                    result["spotify"] = True
            except Exception as error:
                result["spotify"] = f"Fehler: {error}"[:200]
            try:   # pace range for the books you are reading, with calibration (reading_pace.py)
                result["reading"] = reading_pace(inp)
            except Exception as error:
                result["reading"] = {"error": f"{type(error).__name__}: {error}"[:300]}
            try:   # books until New Year's Eve as a distribution, with calibration (forecast.py, forecast_open.py)
                result["forecast"] = year_forecast(inp, inp.get("goal") or 0, result["reading"])
            except Exception as error:
                result["forecast"] = {"error": f"{type(error).__name__}: {error}"[:300]}
            if isinstance(result.get("lanes"), dict) and not result["lanes"].get("error"):
                result["lanes"]["forecast"] = result["forecast"]   # goes to the app with the lanes (table rec_lanes)
                result["lanes"]["reading"] = result["reading"]
            if isinstance(result.get("lanes"), dict) and result["lanes"].get("lanes") is not None:
                result["wege_gespeichert"] = save_lanes(d1, inp["profile"], result["lanes"])
            people = None   # forget right away
            result["content"] = {"mit": sum(1 for b in inp["books"] if b.get("key") in content), "error": problem,
                                  # per profile
                                  "pending": None if pending is None else sum(1 for b in inp["books"] if b.get("key") and b["key"] not in content and b["key"] not in WITHOUT_TEXT),
                                  "without": sum(1 for b in inp["books"] if b.get("key") in WITHOUT_TEXT)}
        except Exception as error:  # one profile must not hold up the others
            result = {"profile": inp.get("profile", "?"), "note": f"Fehler: {error}"}
        results.append(result)
        public_log(f"Profile {len(results)}: {'error' if result.get('note', '').startswith('Fehler') else 'done'}{', saved' if result.get('wege_gespeichert') else ''}")
    try:   # suggestions for profiles created after this run (lanes.py start_lanes), until their own first run
        start = start_lanes(inputs, content)
        stored = save_lanes(d1, START_PROFILE, start)
        public_log(f"Start suggestions: {sum(len(w['books']) for w in start['lanes'])} books{', saved' if stored else ''}")
    except Exception as error:
        public_log(f"Start suggestions failed: {type(error).__name__}")
    # titles and profiles only in the Discord report, never in the public log
    failed = []
    write_report(check_report.report(results, full=[e["profile"] for e in inputs if e.get("full_report")], failed=failed))
    write_facts(check_report.facts(results, problem, failed))
    return results


if __name__ == "__main__":
    try:
        main(sys.argv[1] if len(sys.argv) > 1 else "engine/output")
    except ReadLimitReached as error:   # the engine's share of the D1 day limit is used up: stop, the app keeps the rest
        public_log(f"Stopped: {error}. The rest follows in the next run.")
