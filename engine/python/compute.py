"""Python engine: estimate stars and rate suggestions, with scikit-learn.

Runs on GitHub right after the JavaScript engine (.github/workflows/engine.yml), which wrote one file per profile
(engine/python_input.mjs) with your books, the book DNA, Hardcover and all candidates.

Per profile:
  1. build features (features.py)
  2. look-back test: learn all models with the older 80 %, check on the newest 20 % (models.py)
  3. learn the best model with all books and estimate every candidate
  4. compute the lanes, wish list, "Passt das zu dir?" and reading profile (lanes.py) and save them in D1

JavaScript only prepares the books (compute.mjs, python_input.mjs); the app only displays.

Usage:  python engine/python/compute.py <folder with the input files>
"""

import json
import os
import sys
import time
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).parent))
from features import rated_books_table, table  # noqa: E402
from analysis import LIKED, analyze, choose_by_order  # noqa: E402
from content import WITHOUT_TEXT, fetch as fetch_content  # noqa: E402
import lane_mix  # noqa: E402
from time_travel import factor, friends_list, time_travel  # noqa: E402
from weights import weights  # noqa: E402
from patterns import buttons, mood, tempo  # noqa: E402
from spotify import check_saved as spotify_check, apply as spotify_apply  # noqa: E402
from lanes import report as lanes_report, save as save_lanes, lanes as compute_lanes, start_lanes, START_PROFILE, PER_LANE  # noqa: E402
from people import fetch as fetch_people, discover, hardcover_ids  # noqa: E402
from connection import ReadLimitReached, d1, d1_ready  # noqa: E402
import choice_test  # noqa: E402
import reader_stars  # noqa: E402
import weather  # noqa: E402
from report import public_log, write_report  # noqa: E402
from models import clamp, best_model, final, backtest, top_features  # noqa: E402
from forecast import report as forecast_report, year_forecast  # noqa: E402
from reading_pace import reading_pace, report as reading_report  # noqa: E402

SHOW = 10   # as many suggestions as in the app


def percent(stars):
    """Same scale as the app: 1 star = 0 %, 5 stars = 100 %."""
    return int(round((stars - 1) / 4 * 100))


def suggestions(candidates, stars):
    """The best candidates, at most one book per author, later volumes only when the one before was read."""
    order = np.argsort(-stars)
    chosen, authors = [], set()
    for i in order:
        k = candidates[i]
        if not k["series_ok"] or k["saved"] or k["author"].lower() in authors:
            continue
        authors.add(k["author"].lower())
        chosen.append({"key": k["key"], "title": k["title"], "author": k["author"], "stars": round(float(stars[i]), 2),
                         "fit": percent(stars[i])})
        if len(chosen) >= SHOW:
            break
    return chosen


def compute_profile(inp, content=None, people=None):
    start = time.time()
    X, y, books, K, candidates = table(inp, content, people)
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
    learned, params = final(name, X, y)
    stars = clamp(learned.predict(K)) if len(K) else np.array([])
    result.update({
        "model": name, "params": params, "tests": tests,
        "picks": suggestions(candidates, stars),
        "scores": {k["key"]: round(float(s), 2) for k, s in zip(candidates, stars)},
        "strongest": top_features(learned, list(X.columns)),
    })
    # what the estimate can really do (five tiers, order, features, rating over time)
    try:   # an error in the analysis must not hide the rest (Leute wie du, content)
        result["analysis"] = analyze(X, y, books, name, params, rows)
    except Exception as error:
        result["analyse_fehler"] = f"{type(error).__name__}: {error}"[:300]
    result["seconds"] = round(time.time() - start, 1)
    return result


# ============================================================
# Speichern in D1 (verbindung.py)
# ============================================================

def save(result):
    if d1("CREATE TABLE IF NOT EXISTS engine_python (profile TEXT PRIMARY KEY, computed INTEGER NOT NULL, result TEXT NOT NULL)") is None:
        return False
    d1("INSERT OR REPLACE INTO engine_python (profile, computed, result) VALUES (?, ?, ?)",
       [result["profile"], int(time.time() * 1000), json.dumps(result, ensure_ascii=False)])
    return True


# ============================================================
# Check report (Markdown, sent to Discord)
# ============================================================

def comma(value, places=2):
    return "–" if value is None else f"{value:.{places}f}".replace(".", ",")


def report(results):
    rows = ["## Python-Rechenwerk (Python rechnet, die App zeigt an)", ""]
    for e in results:
        rows += [f"### {e['profile']}", ""]
        rows += lanes_report(e.get("lanes"))   # first: what the app shows
        rows += forecast_report(e.get("forecast"))
        rows += reading_report(e.get("reading"))
        if e.get("note"):
            rows += [e["note"], ""]
            continue
        rows += [f"{e['books']} Bücher mit Sternen und Buch-DNA · {len(e['features'])} Merkmale · {e['seconds']} s", "",
                   "**Rückblick-Test** (an den neuesten 20 % deiner Bücher, so viele Sterne liegt die Schätzung im Schnitt daneben):", "",
                   "| Rechnung | daneben |", "|---|---|"]
        for t in e["tests"]:
            chosen = " ← gewählt" if t["name"] == e["model"] else ""
            rows.append(f"| Python: {t['name']}{chosen} | {comma(t['mae'])} |")
        rows += ["", "Gewählt wird die Rechnung, die deine Bücher am besten **sortiert** (Spalte „Reihenfolge“ unten)."
                 if e.get("chosen_by") == "order" else "Gewählt nach dem kleinsten Fehler (keine Rechnung sortiert besser als der Zufall)."]
        rows.append("")
        rows.append("**Beste Schätzungen (nur zum Vergleich, die App zeigt die Wege):** " + ", ".join(f"{p['title']} ({p['fit']} %){spotify_mark(p)}" for p in e["picks"]))
        rows += spotify_report(e)
        rows.append("")
        rows += analysis_report(e.get("analysis"))
        if e.get("analyse_fehler"):
            rows += [f"**Analyse abgebrochen:** {e['analyse_fehler']}", ""]
        rows += content_report(e.get("content"))
        rows += people_report(e.get("leute_abruf"), e.get("people"), (e.get("analysis") or {}).get("people_alone"))
        rows += discovered_report(e.get("discovered"))
        rows += time_travel_report(e.get("time_travel"))
        rows += lane_mix.report(e.get("lane_mix"), e.get("lane_check"))
        rows += friends_report(e.get("friends"))
        rows += patterns_report(e.get("patterns"))
        rows += weather.report(e.get("weather"))
        if e.get("strongest"):
            rows.append("**Was am meisten zählt** (lineares Modell): " + ", ".join(f"{s['merkmal']} {'+' if s['wirkung'] > 0 else '−'}" for s in e["strongest"]))
            rows.append("")
    return "\n".join(rows) + "\n"


def percent_text(share):
    return "–" if share is None else f"{round(share * 100)} %"


def content_report(i):
    if not i:
        return []
    pending = "" if not i.get("pending") else f", {i['pending']} kommen beim nächsten Lauf dran"
    if i.get("without"):
        pending += f", {i['without']} haben noch keine Beschreibung (die holt das Nachschlagen nach und nach von Hardcover)"
    error = f" **Problem:** {i['error']}" if i.get("error") else ""
    return [f"**Inhalts-Fingerabdrücke:** {i['mit']} deiner Bücher haben einen{pending}.{error}", ""]


def spotify_report(e):
    """One line on whether the Spotify search worked"""
    if isinstance(e.get("spotify"), str):
        return ["", f"**Spotify:** {e['spotify']}"]
    if not e.get("spotify"):
        return []
    items = [b for w in (e.get("lanes") or {}).get("lanes") or [] for b in w["books"] if "spotify" in b] + (e.get("discovered") or [])
    found = sum(1 for b in items if (b.get("spotify") or {}).get("match_kind"))
    error = [b["spotify"]["error"] for b in items if (b.get("spotify") or {}).get("error")]
    saved_entry = [b for b in ((e.get("lanes") or {}).get("stack") or {}).get("all_items") or [] if "spotify" in b]
    saved_found = sum(1 for b in saved_entry if (b.get("spotify") or {}).get("match_kind"))
    error += [b["spotify"]["error"] for b in saved_entry if (b.get("spotify") or {}).get("error")]
    row = (f"**Spotify:** {found} von {len(items)} geprüften Büchern aus den Wegen gibt es gratis als Hörbuch-Album, "
             f"von deiner Merkliste {saved_found} von {len(saved_entry)} "
             "(Spotifys Premium-Hörbücher zählen nicht; jedes Buch wird 30 Tage gemerkt).")
    if error:
        row += f" {len(error)} nicht geprüft, z. B.: {error[0]}"
    return ["", row]


def spotify_mark(b):
    """" · gratis auf Spotify" after a suggestion when it is there as an album"""
    t = b.get("spotify")
    return " · gratis auf Spotify" if t and t.get("match_kind") else ""


def friends_report(items):
    """"Freund:innen lieben\""""
    if not items:
        return []
    z = ["**Freund:innen lieben** (4 oder 5 Sterne, du kennst sie noch nicht):", "",
         "| Buch | Autor:in | Sterne | von | Spotify gratis |", "|---|---|---|---|---|"]
    for f in items:
        z.append(f"| {f['title']} | {f['author'] or '–'} | {comma(f['stars'], 1)} | {', '.join(f['who'])} | {'ja' if (f.get('spotify') or {}).get('match_kind') else '–'} |")
    return z + [""]


AXIS_NAMES = {"weight": "schwer/leicht", "tempo": "Tempo", "focus": "Handlung/Figuren", "style": "Stil", "mood": "Stimmung",
                "humor": "Humor", "fantasy": "Fantastik", "language": "Sprache"}


def patterns_report(m):
    """Mood/variety, pace and your buttons"""
    if not m:
        return []
    z = ["#### Muster in deinem Lesen", ""]
    s = m.get("mood")
    if s and s.get("axis_list"):
        z += [f"**Stimmung / Abwechslung** ({s['books']} Bücher in Lese-Reihenfolge): Lagen deine letzten 3 Bücher auf einer "
              "Achse über deinem Schnitt, wie ist dann das nächste? Zusammenhang über 0 = Schwung (du bleibst dabei), unter 0 = "
              "Gegenbewegung (du wechselst). Daneben: wie weit jede Schätzung für das nächste Buch danebenliegt (kleiner = besser).", "",
              "| Achse | Zusammenhang | Muster | dein Schnitt | Schwung | Gegenbewegung | Jahreszeit |", "|---|---|---|---|---|---|---|"]
        for a in s["axis_list"]:
            f = a["error"]
            z.append(f"| {AXIS_NAMES.get(a['axis'], a['axis'])} | {comma(a['zusammenhang'])} | {a['patterns']} | {comma(f['mean_value'])} | {comma(f['schwung'])} | "
                     f"{comma(f['gegenbewegung'])} | {comma(f['jahreszeit'])} |")
        z.append("")
    elif s and s.get("error"):
        z += [f"**Stimmung:** abgebrochen ({s['error']})", ""]
    t = m.get("tempo")
    if t and t.get("groups"):
        z += ["**Schnell gelesen = besser bewertet?** (Seiten pro Tag zwischen Anfang und Ende, Zusammenhang mit deinen Sternen; "
              "0 = keiner, 1 = perfekt)", "", "| Bücher | wie viele | Zusammenhang | Sterne schnellstes Drittel | Sterne langsamstes Drittel |",
              "|---|---|---|---|---|"]
        for g in t["groups"]:
            z.append(f"| {g['format']} | {g['books']} | {comma(g['rang_tempo'])} | {comma(g['schnell'])} ★ | {comma(g['langsam'])} ★ |")
        z.append("")
    k = m.get("buttons")
    if k is not None and not k.get("error"):
        if not k.get("total"):
            z += ["**Deine Knöpfe** (Will ich lesen / Später / Nicht für mich): noch keine.", ""]
        else:
            names = {"saved": "Will ich lesen", "later": "Später", "never": "Nicht für mich"}
            parts = ", ".join(f"{names.get(a, a)} {n}" for a, n in k["arten"].items())
            z += [f"**Deine Knöpfe:** {parts}. Davon hast du {k['saved_read']} inzwischen gelesen oder angefangen.", ""]
    return z


def time_travel_report(z):
    """Which method suggests the books you then really read?"""
    if not z:
        return []
    if z.get("error"):
        return [f"**Zeitreise-Test:** abgebrochen ({z['error']}).", ""]
    if z.get("skipped"):
        k = z["skipped"]
        return [f"**Zeitreise-Test:** noch nicht möglich, die Wege bleiben „noch nicht gemessen“. Er braucht {k['needed']} "
                f"gelesene Bücher mit Lesedatum und Buch-DNA, da sind {k['with_dna']} (gelesen mit Sternen: {k['read']}, "
                f"davon mit Lesedatum: {k['dated']}).", ""]
    days = ", ".join(t[:7] for t in z["cutoffs"])
    rows = ["#### Zeitreise-Test: Welche Methode schlägt die richtigen Bücher vor?", "",
              f"Das Rechenwerk tut so, als wäre heute {days}, kennt nur deine Bücher bis dahin, und jede Methode sucht "
              f"{z['suggestions']} Bücher aus einem Regal mit allen Büchern, die du da noch nicht gelesen hattest "
              f"({z['shelf']} Bücher: deine späteren, deine ungelesenen und der Pool). Gezählt wird, wie viele davon du danach "
              "gelesen hast und wie viele dir gefallen haben (4 oder 5 Sterne). Besser als der Zufall = die Methode erkennt etwas.", "",
              "| Methode | Vorschläge je Zeitpunkt | danach gelesen | davon gefallen | gegenüber Zufall |", "|---|---|---|---|---|"]
    rng = next((m for m in z["methods"] if m["name"].startswith("Zufall")), None)
    for m in z["methods"]:
        f = factor(m, z["methods"])
        factor_text = "–" if not rng or m is rng or not rng["liked"] or f == float("inf") else f"{f:.1f}×".replace(".", ",")
        if "chance" in m and factor_text != "–":
            factor_text += "¹"
        je = round(m.get("suggestions", 0) / max(1, m.get("zeitpunkte", 1)))
        rows.append(f"| {m['name']} | {je} | {percent_text(m['read_at'])} | {percent_text(m['liked'])} | {factor_text} |")
    rows += ["", "Vorsicht beim Lesen: Der Pool wurde von früheren Vorschlägen gefüllt (oft beliebte Bücher). Eine Methode, "
               "die Pool-Bücher bevorzugt, wirkt hier schlechter, als sie ist. Am aussagekräftigsten ist die Spalte „davon gefallen“."]
    if any("chance" in m for m in z["methods"]):
        rows += ["", "¹ verglichen mit dem Zufall unter den Büchern, die diese Methode überhaupt beurteilen kann (nur Bücher mit "
                   "Inhalts-Fingerabdruck; den haben alle deine Bücher, aber nur ein Teil des Pools, sonst wäre sie zu gut)."]
    if z.get("with_content", 1) < 0.6:
        rows += ["", f"„Inhalt ähnlich“ fehlt noch: erst {percent_text(z['with_content'])} der Bücher haben einen Fingerabdruck."]
    return rows + [""] + weights_report(z.get("weights"))


def weights_report(w):
    """What the measured weights found (weights.py): chosen on the first half of the cut-off dates, checked on the second"""
    check = (w or {}).get("check")
    if not check:
        return []
    num = lambda x: f"{x:g}".replace(".", ",")
    rows = ["**Gemessene Gewichte** (erste Hälfte der Stichtage wählt, zweite prüft; Treffer = später gelesen und gemocht):", ""]
    f = check.get("favorites")
    if f:
        rows.append(f"- Lieblinge: 5 ★ zählt {num(f['five'])}×, gemerkte Bücher zählen {num(f['saved'])}× · "
                    f"Prüfung {f['second']} gegen heute {f['today_second']} Treffer → "
                    + ("übernommen" if f["used"] else "bleibt wie bisher (5 ★ 1×, gemerkt 0×)"))
    c = check.get("fame")
    if c:
        rows.append(f"- Klassiker: Bekanntheit zählt {num(round(c['fame'] * 100))} % · Prüfung {c['second']} gegen heute "
                    f"{c['today_second']} Treffer → " + ("übernommen" if c["used"] else "bleibt bei 60 %"))
    o = check.get("order")
    if o:
        names = {"lane": "nach der Regel des Wegs", "tie": "Regel des Wegs, Sterne-Schätzung nur bei Gleichstand",
                 "estimate": "nach Sterne-Schätzung"}
        rows.append(f"- Reihenfolge in den Wegen: {names.get(o['order'], o['order'])} · "
                    f"Prüfung {o['second']} gegen Regel des Wegs {o['today_second']} Treffer unter den ersten 6 → "
                    + ("übernommen" if o["used"] else "bleibt nach der Regel des Wegs (ohne Sterne-Schätzung)"))
    return rows + [""]


def discovered_report(items):
    """"Das lieben Leute wie du\""""
    if not items:
        return []
    z = ["**Das lieben Leute wie du** (5 Sterne bei deinen ähnlichsten Leser:innen, du kennst sie noch nicht):", "",
         "| Buch | Autor:in | so viele von ihnen | online | Bewertungen | schon im Pool | Spotify gratis |", "|---|---|---|---|---|---|---|"]
    for f in items:
        online = comma(f["online"]) if f.get("online") else "–"
        spotify = "ja" if (f.get("spotify") or {}).get("match_kind") else "–"
        z.append(f"| {f['title']} | {f['author'] or '–'} | {f['people']} | {online} | {f['ratings']} | {'ja' if f['im_pool'] else '–'} | {spotify} |")
    return z + [""]


def people_report(fetch_info, info, alone):
    """Part "Leute wie du\""""
    if not fetch_info:
        return []
    if fetch_info.get("error") and not fetch_info.get("abgerufen"):
        return [f"**Leute wie du:** nicht möglich ({fetch_info['error']}).", ""]
    z = [f"**Leute wie du** (Bewertungen anderer Leute nur während des Laufs, nichts gespeichert; gemessen wird, wie viel MEHR "
         f"als die Masse deine 50 ähnlichsten Leute ein Buch mögen): {fetch_info.get('abgerufen', 0)} "
         f"von {fetch_info.get('books', 0)} Büchern (deine und Kandidaten) abgerufen, {(info or {}).get('people', 0)} ähnliche Leser:innen gefunden, "
         f"{(info or {}).get('mit_wert', 0)} deiner Bücher bekommen einen Wert."
         + (f" Hinweis: {fetch_info['error']}." if fetch_info.get("error") else "")]
    if alone and alone.get("rank") is not None:
        comparison = f" (Online-Bewertung an denselben Büchern: {comma(alone['rang_online'])})" if alone.get("rang_online") is not None else ""
        z.append(f"Allein: Reihenfolge {comma(alone['rank'])}{comparison}. "
                 f"Fanden ähnliche Leute ein Buch besser als sonst, hat es dir in {percent_text(alone['plus']['share'])} der Fälle gefallen "
                 f"({alone['plus']['books']} Bücher), fanden sie es schlechter, in {percent_text(alone['minus']['share'])} "
                 f"({alone['minus']['books']} Bücher).")
    return z + [""]


def class_report(classes):
    """Hit or miss instead of exact stars (analysis.class_test)"""
    if not classes:
        return []
    z = ["", "**Treffer oder Reinfall statt genauer Sterne** (jedes Buch nur aus den Büchern davor; "
         "Trennschärfe 0,5 = Zufall, 1 = perfekt; dazu: unter den 10 % wahrscheinlichsten, wie viele es wirklich waren):", ""]
    for c in classes:
        if not c.get("models"):
            z.append(f"- {c['name']}: zu wenige Bücher ({c['books']})")
            continue
        z += [f"{c['name']}: {c['books']} von {c['tested']} Büchern ({percent_text(c['share'])})", "",
              "| Schätzung aus | Trennschärfe | unter den wahrscheinlichsten |", "|---|---|---|"]
        for m in sorted(c["models"], key=lambda m: -(m["auc"] or 0)):
            z.append(f"| {m['name']} | {comma(m['auc']) if m['auc'] is not None else '–'} | {m['top']['hits']} von {m['top']['shown']} |")
        z.append("")
    return z


def analysis_report(a):
    """Part "What can the suggestions really do?\""""
    if not a:
        return []
    m = a["model"]
    z = ["#### Was kann die Schätzung wirklich?", "",
         f"Geprüft an {a['getestet']} Büchern, jedes nur mit den Büchern davor geschätzt. Insgesamt haben dir "
         f"{percent_text(a['gefallen_gesamt'])} davon gefallen ({LIKED} oder 5 Sterne).", "",
         f"**Fünf Stufen** ({a['chosen']}): Wie vielen Büchern jeder Stufe hast du {LIKED} oder 5 Sterne gegeben?", "",
         "| Stufe | Bücher | gefallen | dein Schnitt |", "|---|---|---|---|"]
    for st in m["tiers"]:
        z.append(f"| {st['stufe']} | {st['books']} | {st['liked']} von {st['books']} ({percent_text(st['share'])}) | {comma(st['mean_value'])} ★ |")
    z += ["", f"**Reihenfolge** (0 = Zufall, 1 = perfekt): {comma(m['rank'])}", ""]
    if a.get("all_items"):
        z += ["**Alle Rechnungen im Vergleich** (jedes Buch nur mit früheren geschätzt, beste Reihenfolge zuerst):", "",
              "| Rechnung | Reihenfolge | daneben | Stufe 5 gefallen | Stufe 1 gefallen |", "|---|---|---|---|---|"]
        for r in a["all_items"]:
            z.append(f"| {r['name']} | {comma(r['rank'])} | {comma(r['mae'])} | {percent_text(r['top'])} | {percent_text(r['bottom'])} |")
        z.append("")
    z += ["**Welche Merkmale tragen?** Dieselbe Rechnung ohne eine Gruppe (Reihenfolge höher = besser):", "",
          "| Rechnung | Reihenfolge | daneben | Stufe 5 gefallen |", "|---|---|---|---|",
          f"| mit allem | {comma(m['rank'])} | {comma(m['mae'])} | {percent_text(m['top'])} |"]
    for o in a["without"]:
        z.append(f"| ohne {o['without']} | {comma(o['rank'])} | {comma(o['mae'])} | {percent_text(o['top'])} |")
    if a.get("nur_online"):
        o = a["nur_online"]
        z.append(f"| nur Online-Bewertung | {comma(o['rank'])} | {comma(o['mae'])} | {percent_text(o['top'])} |")
    z += class_report(a.get("classes"))
    z += single_report(a.get("single"))
    z += ["", "**Dein Bewerten über die Zeit:** " + ", ".join(f"{j['year']}: {comma(j['mean_value'])} ★ ({j['books']})" for j in a["years"]), "",
          f"Schätzung „Schnitt aller Bücher davor“ liegt {comma(a['schnitt_alle']['mae'])} daneben, "
          f"„Schnitt deiner letzten {a['schnitt_letzte']['count']}“ {comma(a['schnitt_letzte']['mae'])}, das Modell {comma(m['mae'])}.", ""]
    return z


def feature_name(column):
    """Column name → readable ("thema_exil_und_migration" → "Thema: exil und migration")"""
    prefixes = {"dna_": "Achse: ", "tag_": "Schlagwort: ", "thema_": "Thema: ", "era_": "Zeit: ", "pov_": "Erzählt: ",
                "lang_": "Originalsprache: ", "online_": "Online: ", "autor_": "Autor:in: ", "inhalt_": "Inhalt: ", "zeit_": "Zeitraum: "}
    for prefix, label in prefixes.items():
        if column.startswith(prefix):
            return label + column[len(prefix):].replace("_", " ")
    return column.replace("_", " ")


def single_report(e, shown=8):
    """Part "Was bei dir zählt": every feature on its own"""
    if not e or not e.get("checked"):
        return []
    text = lambda rows: ", ".join(f"{feature_name(c)} ({comma(r)})" for c, r, _ in rows[:shown])
    z = ["", f"**Was bei dir zählt** (jedes Merkmal allein, Rangkorrelation mit deinen Sternen; {e['checked']} Merkmale geprüft):", ""]
    if e["plus"]:
        z.append(f"- mehr Sterne: {text(e['plus'])}")
    if e["minus"]:
        z.append(f"- weniger Sterne: {text(e['minus'])}")
    if e["nothing"]:
        z.append(f"- sagt nichts über dich ({len(e['nothing'])}): {', '.join(feature_name(c) for c in e['nothing'][:20])}"
                 + (f" und {len(e['nothing']) - 20} weitere" if len(e["nothing"]) > 20 else ""))
    return z


SPOTIFY_PER_LANE = PER_LANE   # every book a lane shows is checked on Spotify (remembered for 30 days)


def rated_books(e):
    return sum(1 for b in e["books"] if b.get("stars") is not None)


def friends_of(inp, inputs):
    """The profiles this one follows, with enough ratings (never chosen: all the others)."""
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
            result["friends"] = friends_list(inp, friends)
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
        stored = save(result)
        public_log(f"Profile {len(results)}: {'error' if result.get('note', '').startswith('Fehler') else 'done'}{', saved' if stored else ''}")
    try:   # suggestions for profiles created after this run (lanes.py start_lanes), until their own first run
        start = start_lanes(inputs, content)
        stored = save_lanes(d1, START_PROFILE, start)
        public_log(f"Start suggestions: {sum(len(w['books']) for w in start['lanes'])} books{', saved' if stored else ''}")
    except Exception as error:
        public_log(f"Start suggestions failed: {type(error).__name__}")
    text = report(results)
    if choice_test.enabled():   # test for the report only: how you pick books (choice_test.py)
        # every profile with enough books (people choose differently: some read in theme phases); the parts with
        # Hardcover requests (spread, 5★ against 1★, reviews) only for the largest
        largest_inp = max(inputs, key=rated_books)
        budget = {"left": choice_test.FINE_PER_RUN}
        for e in sorted([e for e in inputs if choice_test.eligible(e)], key=lambda e: e is not largest_inp):
            try:
                text += "\n".join(choice_test.report(choice_test.run(e, full=e is largest_inp, budget=budget))) + "\n"
            except Exception as error:
                text += f"\n## Test: Wie du auswählst\n\nAbgebrochen: {type(error).__name__}: {str(error)[:200]}\n"
        public_log("Choice test: done")
        try:   # readers who rated your books like you (reader_stars.py, goodbooks ratings), report only
            text += "\n".join(reader_stars.report(reader_stars.run(inputs))) + "\n"
        except Exception as error:
            text += f"\n## Test: Leser:innen wie du\n\nAbgebrochen: {type(error).__name__}: {str(error)[:200]}\n"
        public_log("Readers test: done")
    write_report(text)   # titles and profiles only in the Discord report, never in the public log
    return results


if __name__ == "__main__":
    try:
        main(sys.argv[1] if len(sys.argv) > 1 else "engine/output")
    except ReadLimitReached as error:   # the engine's share of the D1 day limit is used up: stop, the app keeps the rest
        public_log(f"Stopped: {error}. The rest follows in the next run.")
