"""The Python part of the check report: compact tables, one row (or column) per profile, the same every night.

What it means is written once in engine/README.md ("The check report"), so the report itself only holds numbers. The
lanes are written out for the admin's profile only (`full` in the input file), the others appear as counts.
`facts()` hands the errors and the main numbers to the summary on top (engine/overview.mjs).
"""

from time_travel import factor

LANES_SHOWN = 5      # books per lane in the written-out lanes
FEATURES_SHOWN = 6
AXIS_NAMES = {"weight": "schwer", "tempo": "Tempo", "focus": "Figuren", "style": "Stil", "mood": "Stimmung",
              "humor": "Humor", "fantasy": "Fantastik", "language": "Sprache"}
NO = "–"


def num(value, places=2):
    return NO if value is None or value != value else f"{round(value, places) + 0:.{places}f}".replace(".", ",")


def signed(value, places=2):
    return NO if value is None or value != value else ("+" if value > 0 else "") + num(value, places)


def pct(share):
    return NO if share is None else f"{round(share * 100)} %"


def times(value):
    return NO if value is None or value == float("inf") else f"{value:.1f}×".replace(".", ",")


def label(profile):
    """"person-1a2b" → "person" (the ids end with a random part)"""
    return profile.rsplit("-", 1)[0] or profile


def table(title, head, rows, note=""):
    rows = [r for r in rows if r]
    if not rows:
        return []
    return [f"**{title}**" + (f" ({note})" if note else ""), "", f"| {' | '.join(head)} |", f"|{'---|' * len(head)}",
            *(f"| {' | '.join(str(c) for c in r)} |" for r in rows), ""]


def matrix(title, first, results, cells, note=""):
    """cells: {row name: {profile: text}} → one column per profile that has any value"""
    who = [e["profile"] for e in results if any(e["profile"] in row for row in cells.values())]
    return table(title, [first, *map(label, who)], [[name, *(row.get(p, NO) for p in who)] for name, row in cells.items()], note)


def _collect(results, pick):
    """pick(result) → [(row name, text)]; rows in the order they first appear"""
    cells = {}
    for e in results:
        for name, text in pick(e) or []:
            cells.setdefault(name, {})[e["profile"]] = text
    return cells


# ------------------------------------------------------------ suggestions

def base_table(results):
    def row(e):
        w, c = e.get("lanes") or {}, e.get("content") or {}
        found = [b for lane in w.get("lanes") or [] for b in lane["books"] if "spotify" in b]
        saved = [b for b in (w.get("stack") or {}).get("all_items") or [] if "spotify" in b]
        free = lambda books: sum(1 for b in books if (b.get("spotify") or {}).get("match_kind"))   # noqa: E731
        fits = [b for b in w.get("fits") or [] if b.get("finished")]
        k = w.get("buttons") or {}
        return [label(e["profile"]), e.get("books", NO), w.get("candidates", NO), len(w.get("next_volumes") or []),
                len(w.get("other_title") or []), w.get("series_names") or 0,
                f"{k.get('saved', 0)}/{k.get('nicht_fuer_mich', 0)}/{k.get('aus', 0)}",
                f"{free(found)}/{len(found)}", f"{free(saved)}/{len(saved)}",
                f"{sum(1 for b in fits if b['correct'])}/{len(fits)}",
                f"{c.get('mit', 0)}/{c.get('pending') or 0}/{c.get('without', 0)}"]
    return table("Grundlage", ["Profil", "★ + DNA", "Kandidaten", "nächste Bände", "anderer Titel", "nur Reihenname",
                               "will/nie/aus", "Spotify Wege", "Spotify Liste", "Schätzung ±0,5", "Fingerabdruck ja/offen/ohne"],
                 [row(e) for e in results])


def lanes_table(results):
    def cells(e):
        for lane in (e.get("lanes") or {}).get("lanes") or []:
            other = lane.get("factor") and lane.get("measured") and "own" not in lane["measured"]
            yield lane["name"], f"{len(lane['books'])} · {times(lane.get('factor'))}{'*' if other else ''}"
    return matrix("Wege", "Weg", results, _collect(results, cells), "Bücher · Faktor gegen Zufall, * = von den anderen Profilen")


def full_lanes(e):
    """The lanes written out, as the app shows them"""
    w = e.get("lanes") or {}
    if not w.get("lanes"):
        return []
    z = [f"### Vorschläge von {label(e['profile'])}", ""]
    for lane in w["lanes"]:
        z.append(f"**{lane['name']}** ({len(lane['books'])} · {times(lane.get('factor'))})")
        for b in lane["books"][:LANES_SHOWN]:
            spotify = " · Spotify" if (b.get("spotify") or {}).get("link") else ""
            z.append(f"- {b['title']} – {b['author']}: {b['reason']}{spotify}")
        z.append("")
    stack = w.get("stack") or {}
    if stack.get("all_items"):
        names = {b["key"]: b["title"] for b in stack["all_items"]}
        z += [f"**Will ich lesen** ({len(names)}), jetzt lesen: " + ", ".join(names[k] for k in stack["now"]), ""]
    if w.get("other_title"):
        z += ["**Schon gelesen unter anderem Titel:** " + ", ".join(w["other_title"][:10]), ""]
    if w.get("next_volumes"):
        z += ["**Nächste Bände:** " + "; ".join(f"{v['title']} ({v['why']})" for v in w["next_volumes"][:30]), ""]
    return z


# ------------------------------------------------------------ estimate

def _best(a):
    """The calculation with the best order (the first row, choose_by_order sorts them)"""
    return max(a.get("all_items") or [None], key=lambda r: -9 if r is None or r["rank"] is None else r["rank"])


def estimate_table(results):
    def row(e):
        a = e.get("analysis")
        if not a:
            return [label(e["profile"]), e.get("note") or "nicht geprüft", *[NO] * 9]
        m, best, online = a["model"], _best(a), a.get("nur_online") or {}
        return [label(e["profile"]), e["model"], a["getestet"], num(m["rank"]), num(m["mae"]), pct(m["top"]), pct(m["tiers"][0]["share"]),
                pct(a["gefallen_gesamt"]), best["name"] if best and best["name"] != e["model"] else "=",
                num(best["rank"]) if best else NO, f"{num(online.get('rank'))} / {num(online.get('mae'))}"]
    return table("Sterne-Schätzung", ["Profil", "gewählt", "geprüft", "Reihenfolge", "daneben", "Stufe 5", "Stufe 1", "alle",
                                      "beste", "Reihenfolge", "nur online"], [row(e) for e in results])


def groups_table(results):
    def cells(e):
        a = e.get("analysis") or {}
        for o in a.get("without") or []:
            if o["rank"] is not None and a["model"]["rank"] is not None:
                yield o["without"], signed(o["rank"] - a["model"]["rank"])
    return matrix("Reihenfolge ohne eine Merkmalsgruppe", "ohne", results, _collect(results, cells), "minus = die Gruppe hilft")


def classes_table(results):
    def cells(e):
        for c in (e.get("analysis") or {}).get("classes") or []:
            for m in c.get("models") or []:
                yield f"{c['name']}: {m['name']}", f"{num(m['auc'])} · {m['top']['hits']}/{m['top']['shown']}"
    return matrix("Treffer oder Reinfall", "Klasse: Schätzung", results, _collect(results, cells),
                  "Trennschärfe, 0,5 = Zufall · Treffer unter den wahrscheinlichsten 10 %")


def feature_name(column):
    """Column name → readable ("thema_exil_und_migration" → "Thema: exil und migration")"""
    prefixes = {"dna_": "Achse: ", "tag_": "Schlagwort: ", "thema_": "Thema: ", "era_": "Zeit: ", "pov_": "Erzählt: ",
                "lang_": "Originalsprache: ", "online_": "Online: ", "autor_": "Autor:in: ", "inhalt_": "Inhalt: ", "zeit_": "Zeitraum: "}
    for prefix, name in prefixes.items():
        if column.startswith(prefix):
            return name + column[len(prefix):].replace("_", " ")
    return column.replace("_", " ")


def features_table(results):
    def row(e):
        s = (e.get("analysis") or {}).get("single")
        if not s or not s.get("checked"):
            return None
        text = lambda rows: ", ".join(f"{feature_name(c)} {signed(r)}" for c, r, _ in rows[:FEATURES_SHOWN]) or NO   # noqa: E731
        return [label(e["profile"]), text(s["plus"]), text(s["minus"]), f"{len(s['nothing'])} von {s['checked']}"]
    return table("Einzelne Merkmale und Sterne", ["Profil", "mehr Sterne", "weniger Sterne", "ohne Zusammenhang"], [row(e) for e in results])


# ------------------------------------------------------------ time travel

def time_travel_table(results):
    def cells(e):
        z = e.get("time_travel") or {}
        for m in z.get("methods") or []:
            own = (e.get("lane_mix") or {}).get(m["name"]) or {}
            if m["name"].startswith("Zufall"):
                text = pct(m["liked"])
            elif "own" in own:
                text = f"{times(own['own'])} ({num(own['own_low'], 1)}–{num(own['own_high'], 1)})"
            else:
                text = times(factor(m, z["methods"]))
            yield m["name"], text
    checked = _collect(results, lambda e: [("Prüfung eigene / andere / gemischt", " / ".join(num(e["lane_check"][k]) for k in ("own", "group", "mixed")))]
                       if e.get("lane_check") else [])
    z = matrix("Zeitreise", "Methode", results, {**_collect(results, cells), **checked},
               "gefallene Bücher gegen Zufall, 90-%-Spanne; Zufall: Anteil gefallen")
    waiting = [f"{label(e['profile'])} {e['time_travel']['skipped']['with_dna']}/{e['time_travel']['skipped']['needed']}"
               for e in results if (e.get("time_travel") or {}).get("skipped")]
    return z + ([f"Zeitreise noch nicht möglich (gelesen mit Datum und DNA / nötig): {', '.join(waiting)}", ""] if waiting else [])


def weights_table(results):
    orders = {"lane": "Weg", "tie": "Weg, dann Schätzung", "estimate": "Schätzung"}

    def row(e):
        check = ((e.get("time_travel") or {}).get("weights") or {}).get("check")
        if not check:
            return None
        cell = lambda w, text: NO if not w else f"{text(w)} · {w['second']}:{w['today_second']} {'übernommen' if w['used'] else 'nein'}"   # noqa: E731
        return [label(e["profile"]), cell(check.get("favorites"), lambda w: f"5 ★ {w['five']:g}×, gemerkt {w['saved']:g}×".replace(".", ",")),
                cell(check.get("fame"), lambda w: pct(w["fame"])), cell(check.get("order"), lambda w: orders.get(w["order"], w["order"]))]
    return table("Gemessene Gewichte", ["Profil", "Lieblinge", "Klassiker: Bekanntheit", "Reihenfolge im Weg"],
                 [row(e) for e in results], "Treffer neu : heute")


# ------------------------------------------------------------ forecasts

def _calibration(rows, chosen, name=lambda r: r["name"]):
    """chosen and best calculation: "80 % · Wertung 3,86" """
    cell = lambda r: NO if not r else f"{pct(r['coverage'])} · {num(r['score'])}"   # noqa: E731
    best = rows[0] if rows else None
    return [cell(chosen), "=" if best is chosen or not best else f"{name(best)}: {cell(best)}"]


def pace_table(results):
    rows = []
    for e in results:
        for group, kind in (("book", "Buch"), ("audio", "Hörbuch")):
            g = ((e.get("reading") or {}).get("groups") or {}).get(group)
            if not g or g.get("note"):
                continue
            chosen = next((r for r in g["calibration"] if (not r["window"] if g.get("keep_app_range") else r["name"] == g["method"])), None)
            rows.append([label(e["profile"]), kind, f"{num(g['p10'], 0)} / {num(g['p50'], 0)} / {num(g['p90'], 0)}", g["tests"],
                         g["method"].replace("Monte Carlo, ", "") + (" (alte Spanne bleibt)" if g.get("keep_app_range") else ""),
                         *_calibration(g["calibration"], chosen)])
    return table("Tempo", ["Profil", "Art", "Seiten/Tag 10/50/90 %", "Tests", "gewählt", "getroffen · Wertung", "beste"], rows, "Soll: 80 % getroffen")


def entry_table(results):
    def row(e):
        x = (e.get("reading") or {}).get("entry") or {}
        if not x.get("rows"):
            return None
        chosen = next((r for r in x["rows"] if r["sigma"] == x["sigma"] and r.get("factor") == x.get("factor")), x["rows"][0])
        without = next((r for r in x["rows"] if r["name"].startswith("ohne Eintrag")), None)
        return [label(e["profile"]), f"{x['pairs']} aus {x['books']}", f"Breite {num(x['sigma'], 1)}, ×{num(x.get('factor') or 1, 1)}",
                pct(chosen["error"]), pct(chosen["bias"]), pct(without["error"]) if without else NO]
    return table("Eingetragener Lesestand", ["Profil", "Paare", "gewählt", "daneben", "Tendenz", "ohne Eintrag"], [row(e) for e in results])


def year_table(results):
    def row(e):
        f = e.get("forecast") or {}
        if f.get("p50") is None:
            return None
        chosen = next((r for r in f["calibration"] if (not r["block"] if f.get("keep_app_range") else r["name"] == f["method"])), None)
        done = f["done"]
        # without a single test the simulation is only the pace so far (91 / 91 / 91), the app then shows its own number
        tested = bool(f["calibration"])
        return [label(e["profile"]), done, f["days_left"],
                f"{done + round(f['p10'])} / {done + round(f['p50'])} / {done + round(f['p90'])}" if tested else NO,
                f"{f['goal']}: {pct(f.get('goal_chance'))}" if f.get("goal") and tested else NO, f["method"], *_calibration(f["calibration"], chosen)]
    return table("Jahresprognose", ["Profil", "gelesen", "Tage", "Silvester 10/50/90 %", "Ziel: Chance", "gewählt", "getroffen · Wertung", "beste"],
                 [row(e) for e in results])


# ------------------------------------------------------------ patterns

def patterns_table(results):
    def cells(e):
        m = e.get("patterns") or {}
        for a in (m.get("mood") or {}).get("axis_list") or []:
            yield AXIS_NAMES.get(a["axis"], a["axis"]), signed(a["zusammenhang"]) + ("!" if a["patterns"] != "kein klares Muster" else "")
        for g in (m.get("tempo") or {}).get("groups") or []:
            yield f"Tempo und Sterne: {g['format']}", f"{signed(g['rang_tempo'])} ({g['books']})"
        k = m.get("buttons") or {}
        if k.get("total"):
            yield "Knöpfe, davon gelesen", f"{k['total']}, {k['saved_read']}"
    return matrix("Muster", "Zusammenhang", results, _collect(results, cells),
                  "nächstes Buch wie die letzten 3: über 0 = Schwung, unter 0 = Wechsel, ! = klar")


def weather_table(results):
    names = (("rain", "Regen"), ("sun", "Sonne"), ("warm", "wärmer"), ("travel", "Reisetage"), ("home_net", "WLAN zuhause"))
    free_names = (("holiday", "Feiertage"), ("weekend", "Wochenende"), ("between", "zwischen den Jahren"), ("vacation", "Urlaub"))

    def cell(x):
        return f"{signed(x['pages'], 0)} ({num(x['low'], 0)} bis {num(x['high'], 0)}; {x['days']}){' **echt**' if x['real'] else ''}"

    def cells(e):
        r = e.get("weather") or {}
        free = r.get("days_off") or {}
        for source, pairs in ((r, names), (free, free_names)):
            for key, name in pairs:
                if source.get(key):
                    yield name, cell(source[key])
        if free.get("days"):
            yield "Lesetage, davon mit Ort / Urlaub", f"{free['days']}, {r.get('recorded', 0)} / {free.get('vacation_days', 0)}"
    return matrix("Wetter und freie Tage", "Seiten/Tag", results, _collect(results, cells), "90-%-Spanne; Zahl der Tage")


def people_lines(results):
    """Only with ENGINE_PEOPLE=1 (people.py)"""
    z = []
    for e in results:
        info, alone = e.get("leute_abruf"), (e.get("analysis") or {}).get("people_alone") or {}
        if info:
            z += [f"**Leute wie du, {label(e['profile'])}:** {info.get('abgerufen', 0)} von {info.get('books', 0)} Büchern abgerufen, "
                  f"{(e.get('people') or {}).get('people', 0)} ähnliche Leser:innen, Reihenfolge allein {num(alone.get('rank'))}, "
                  f"Vorschläge: {', '.join(b['title'] for b in e.get('discovered') or []) or NO}", ""]
    return z


def report(results, full=(), failed=None):
    """full: profiles whose lanes are written out, failed: collects what could not be written (for facts)"""
    if not results:
        return ""
    failed = [] if failed is None else failed

    def written(part, data):
        try:   # one broken table must not take the rest of the report with it
            return part(data)
        except Exception as error:
            failed.append(f"Bericht, {part.__name__}: {type(error).__name__} {error}")
            return []
    rows = ["## Vorschläge und Schätzung", ""]
    for part in (base_table, lanes_table, estimate_table, groups_table, classes_table, features_table, time_travel_table, weights_table, people_lines):
        rows += written(part, results)
    rows += ["## Tempo, Prognose, Muster", ""]
    for part in (pace_table, entry_table, year_table, patterns_table, weather_table):
        rows += written(part, results)
    for e in results:
        if e["profile"] in full:
            rows += written(full_lanes, e)
    return "\n".join(rows) + "\n"


# ------------------------------------------------------------ for the summary on top

def errors(e):
    """Everything that went wrong for one profile"""
    out = [e["note"]] if str(e.get("note") or "").startswith("Fehler") else []
    parts = {"Wege": e.get("lanes"), "Prognose": e.get("forecast"), "Tempo": e.get("reading"), "Lesestand": (e.get("reading") or {}).get("entry"),
             "Zeitreise": e.get("time_travel"), "Wetter": e.get("weather"), "Leute wie du": e.get("leute_abruf"),
             **{f"Muster ({name})": part for name, part in (e.get("patterns") or {}).items()}}
    out += [f"{name}: {part['error']}" for name, part in parts.items() if isinstance(part, dict) and part.get("error")]
    out += [f"{name}: {e[key]}" for key, name in (("analyse_fehler", "Analyse"), ("order_error", "Vergleich der Rechnungen")) if e.get(key)]
    if isinstance(e.get("spotify"), str):
        out.append(f"Spotify: {e['spotify']}")
    if e.get("wege_gespeichert") is False:
        out.append("Wege nicht gespeichert")
    return out


def facts(results, problem="", failed=()):
    """→ {"errors": […], "profiles": {id: {name: value}}} (engine/overview.mjs)"""
    found = [f"{label(e['profile'])}: {text}" for e in results for text in errors(e)] + list(failed)
    if problem:
        found.append(f"Inhalts-Fingerabdrücke: {problem}")
    profiles = {}
    for e in results:
        a, lanes = e.get("analysis") or {}, (e.get("lanes") or {}).get("lanes") or []
        measured = [w for w in lanes if w.get("factor")]
        top = max(measured, key=lambda w: w["factor"]) if measured else None
        profiles[e["profile"]] = {"★ + DNA": e.get("books"), "Schätzung": e.get("model"), "Reihenfolge": (a.get("model") or {}).get("rank"),
                                  "Vorschläge": sum(len(w["books"]) for w in lanes), "bester Weg": top["name"] if top else None,
                                  "Faktor": round(top["factor"], 1) if top else None}
    return {"errors": found, "profiles": profiles}
