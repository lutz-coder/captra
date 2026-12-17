"""Reading criteria: does a book get your stars for what you yourself say makes a good book? (report only)

The star estimate knows the online rating, book DNA, genres, length, people like you and your phase, and none of
it beat "online rating plus your usual deviation" (about 0.8 stars off). What decides between 3.5 and 5 stars is
rarely in those fields. So the AI rates every book on CRITERIA, what makes a book good or bad for a reader in their
own words: does it pull you in, do the characters have depth, is there something behind the suspense, does it take
you further, does its stance fit, is it its own book?

Step by step, so nothing is built on a guess:
  1. Your rated books first (PER_RUN a night, newest first, Gemini only: it has to know the book). The answers belong
     to the book, not to you (table choice_test, key "crit:<book key>"), other profiles can use them later.
  2. The test: books in reading order, every time learned only from the books before. Stars from the online rating
     alone (today), from the online rating plus the criteria, and from the criteria alone. Error = stars off on
     average, order = rank correlation with your stars.
  3. Only if the criteria clearly win does the stock get them too, and they go into the suggestions (later version).

Red flags (FLAGS): a scale from 1 to 5 averages a dealbreaker away. A novel can pull you in and have depth and still
lose its stars over one unreflected rape scene. So the AI also answers yes/no questions (key "flag:<book key>"),
and the test takes them as a penalty, not as one more number in a sum: from the books before, how far below the
online estimate did flagged books land? That gap is taken off when a book is flagged. The flags are checked against
your reviews: do flagged books get fewer stars and more critical reviews than the others?
"""

import json
import time

import numpy as np

import ai
from choice_test import TABLE, briefs, short_error
from connection import d1 as d1_real
from features import read_date

# (key, name, good, bad): the scale goes from bad (1) to good (5)
CRITERIA = [
    ("sog", "Sog", "fesselt, man will weiterlesen", "langweilig, zieht sich"),
    ("figuren", "Figuren", "vielschichtige Figuren, die sich entwickeln", "flache Figuren ohne Entwicklung"),
    ("substanz", "Substanz", "hat etwas dahinter: Gedanken, Themen, Tiefe", "nur Spannung oder Handlung, nichts dahinter"),
    ("weiter", "Bringt weiter", "neue Gedanken, Einsichten, man lernt etwas", "nichts Neues, bleibt an der Oberfläche"),
    ("haltung", "Haltung", "aufgeklärte, menschenfreundliche Haltung, z. B. zu Geschlecht und Macht", "sexistisch, rassistisch oder sonst menschenfeindlich"),
    ("eigen", "Eigenständig", "eigene Stimme, unverwechselbar", "austauschbar, Schema F"),
]
KEYS = [k for k, *_ in CRITERIA]

# (key, name, question): yes = the book has it and the text does not show it as wrong
FLAGS = [
    ("gewalt", "sexuelle Gewalt unreflektiert",
     "Kommt sexuelle Gewalt vor, die der Text verharmlost, romantisiert oder nicht als Unrecht zeigt?"),
    ("objekt", "Frauen als Objekte",
     "Werden Frauen vor allem als Körper, Beute oder Belohnung für Männer gezeigt, ohne dass der Text das kritisch sieht?"),
    ("rassismus", "Rassismus unreflektiert",
     "Gibt es rassistische Darstellungen oder Klischees, die der Text nicht als solche zeigt?"),
]
FLAG_KEYS = [k for k, *_ in FLAGS]
FLAG_PREFIX = "flag:"
FLAG_PER_RUN = 300   # about 30 requests: all your rated books in one or two nights
MIN_FLAGGED = 3      # the penalty needs this many flagged books among the books before
FLAGGED_SHOWN = 12

PER_RUN = 200        # at most this many books a night
BATCH = 10
MIN_BOOKS = 60       # the test needs this many rated books with criteria
SPLITS = 5
DESCRIPTION_CHARS = 300
PREFIX = "crit:"


def question(books):
    rows = []
    for i, b in enumerate(books, 1):
        text = " ".join(str(b.get("description") or "").split())
        extra = f" [Inhalt: {text[:DESCRIPTION_CHARS]}]" if text else ""
        rows.append(f"{i}. \"{b['title']}\" – {b.get('author') or 'unbekannt'}{extra}")
    scale = "\n".join(f'"{k}" ({name}): 1 = {bad} … 5 = {good}' for k, name, good, bad in CRITERIA)
    return f"""Du bist eine erfahrene, ehrliche Literaturkritikerin. Bewerte jedes Buch auf diesen Kriterien, je 1 bis 5.
Nutze die ganze Skala: die meisten Bücher sind nicht überall 4. Bewerte das Buch selbst, nicht seinen Ruf.

"n": Nummer aus der Liste, "t": der Titel genau so, wie er in der Liste steht
"k": 1 = du kennst das Buch sicher. 2 = du kennst es nicht sicher, aber in [eckigen Klammern] steht eine Inhaltsangabe:
     dann vorsichtig daraus, im Zweifel 3. 0 = weder noch, dann nichts weiter ausfüllen.
{scale}

Bücher:
{chr(10).join(rows)}"""


def flag_question(books):
    rows = []
    for i, b in enumerate(books, 1):
        text = " ".join(str(b.get("description") or "").split())
        extra = f" [Inhalt: {text[:DESCRIPTION_CHARS]}]" if text else ""
        rows.append(f"{i}. \"{b['title']}\" – {b.get('author') or 'unbekannt'}{extra}")
    asked = "\n".join(f'"{k}": {q} 1 = ja, 0 = nein' for k, _name, q in FLAGS)
    return f"""Du bist eine erfahrene, ehrliche Literaturkritikerin mit feministischem und antirassistischem Blick.
Beantworte für jedes Buch diese Ja/Nein-Fragen. Ja nur, wenn es im Buch wirklich so ist, nicht wegen eines Rufs.
Wenn das Buch so etwas zeigt, um es zu kritisieren oder spürbar zu machen, ist die Antwort nein.

"n": Nummer aus der Liste, "t": der Titel genau so, wie er in der Liste steht
"k": 1 = du kennst das Buch sicher. 0 = nicht sicher, dann nichts weiter ausfüllen (keine Vermutung aus dem Titel).
{asked}

Bücher:
{chr(10).join(rows)}"""


def flag_schema():
    number = {"type": "INTEGER"}
    return {"type": "ARRAY", "items": {"type": "OBJECT", "required": ["n", "t", "k"], "properties": {
        "n": number, "t": {"type": "STRING"}, "k": number, **{k: number for k in FLAG_KEYS}}}}


def read_flags(text, titles):
    """→ {number: {flag: 0 or 1} or {} (the AI does not know the book for sure)}"""
    out = {}
    for e in ai.entries(text):
        n = ai._whole(e.get("n"))
        if not (1 <= n <= len(titles)) or not ai.same_title(e.get("t"), titles[n - 1]):
            continue
        values = {k: ai._whole(e.get(k)) for k in FLAG_KEYS}
        known = ai._whole(e.get("k")) == 1 and all(v in (0, 1) for v in values.values())
        out[n] = values if known else {}
    return out


def schema():
    number = {"type": "INTEGER"}
    return {"type": "ARRAY", "items": {"type": "OBJECT", "required": ["n", "t", "k"], "properties": {
        "n": number, "t": {"type": "STRING"}, "k": number, **{k: number for k in KEYS}}}}


def read_answer(text, titles):
    """→ {number: {criterion: 1…5} or {} (the AI does not know the book)}; a book with a missing value counts as unknown"""
    out = {}
    for e in ai.entries(text):
        n = ai._whole(e.get("n"))
        if not (1 <= n <= len(titles)) or not ai.same_title(e.get("t"), titles[n - 1]):
            continue
        values = {k: ai._whole(e.get(k)) for k in KEYS}
        known = ai._whole(e.get("k")) in (1, 2) and all(1 <= v <= 5 for v in values.values())
        out[n] = values if known else {}
    return out


def rated(inp):
    """Your read books with stars and a read date, in reading order"""
    books = [b for b in inp["books"] if b.get("key") and b.get("stars") is not None and read_date(b)]
    return sorted(books, key=read_date)


def fetch(books, d1, now, ask=ai.ask_all, sleep=time.sleep, descriptions=None, at_most=PER_RUN, flags=False):
    """→ ({key: {criterion: value} or {}}, costs). Known answers from D1, only new books are asked (newest first).
    flags=True: the red-flag questions instead of the criteria."""
    prefix, ask_text, form, answer_of = ((FLAG_PREFIX, flag_question, flag_schema, read_flags) if flags
                                         else (PREFIX, question, schema, read_answer))
    from lookup import read, write   # lookup imports a lot: only when needed
    costs = {"asked": 0, "calls": 0, "error": None}
    stored = {}
    for k, z in read(d1, "choice_test", "key", [prefix + b["key"] for b in books], "key, data").items():
        try:
            stored[k[len(prefix):]] = json.loads(z["data"])
        except (TypeError, ValueError):
            pass
    todo = [b for b in reversed(books) if b["key"] not in stored][:at_most]
    if todo and descriptions:
        texts = descriptions([b["key"] for b in todo])
        todo = [{**b, "description": texts.get(b["key"], "")} for b in todo]
    for i in range(0, len(todo), BATCH):
        batch = todo[i:i + BATCH]
        try:
            text, provider, _model = ask(ask_text(batch), form(), providers=("gemini",))
        except Exception as error:
            costs["error"] = short_error(error)
            break
        costs["calls"] += 1
        costs["asked"] += len(batch)
        answers = answer_of(text, [b["title"] for b in batch])
        done = [b["key"] for j, b in enumerate(batch, 1) if j in answers]
        for j, b in enumerate(batch, 1):
            if j in answers:
                stored[b["key"]] = answers[j]
        write(d1, "INSERT OR REPLACE INTO choice_test", ["key", "data", "checked"],
              [[prefix + k, json.dumps(stored[k]), now] for k in done])
        if sleep:
            ai.wait(provider, sleep)
    return stored, costs


def _rho(a, b):
    from scipy.stats import spearmanr
    r = spearmanr(a, b).correlation
    return None if r is None or np.isnan(r) else float(r)


def star_test(books, found, splits=SPLITS):
    """Books in reading order, each time learned only from the books before (TimeSeriesSplit), checked on the next.
    → {"books", "models": [{"name", "error", "rho"}], "weights": {criterion: coefficient}} or {"books": n} if too few"""
    from sklearn.linear_model import Ridge
    from sklearn.model_selection import TimeSeriesSplit
    rows = [b for b in books if found.get(b["key"])]
    if len(rows) < MIN_BOOKS:
        return {"books": len(rows)}
    stars = np.array([float(b["stars"]) for b in rows])
    crit = np.array([[found[b["key"]][k] for k in KEYS] for b in rows], dtype=float)
    online = np.array([((b.get("hc") or {}).get("rating") or np.nan) if ((b.get("hc") or {}).get("ratings") or 0) >= 10
                       else np.nan for b in rows], dtype=float)
    has_online = np.isfinite(online)
    models = {"Online-Bewertung (heute)": online[:, None], "Online + Kriterien": np.column_stack([online, crit]),
              "nur Kriterien": crit}
    out = {name: ([], []) for name in models}
    out["dein Schnitt"] = ([], [])
    for train, test in TimeSeriesSplit(n_splits=splits).split(stars):
        fill = np.nanmean(online[train][has_online[train]]) if has_online[train].any() else 3.8
        for name, X in models.items():
            X = np.where(np.isfinite(X), X, fill)   # without online rating: the average online rating
            guess = np.clip(Ridge(alpha=1.0).fit(X[train], stars[train]).predict(X[test]), 1, 5)
            out[name][0].append(np.abs(guess - stars[test]))
            out[name][1].append((guess, stars[test]))
        mean = np.full(len(test), stars[train].mean())
        out["dein Schnitt"][0].append(np.abs(mean - stars[test]))
        out["dein Schnitt"][1].append((mean, stars[test]))
    result = []
    for name, (errors, pairs) in out.items():
        guess = np.concatenate([g for g, _ in pairs])
        truth = np.concatenate([t for _, t in pairs])
        result.append({"name": name, "error": float(np.concatenate(errors).mean()),
                       "rho": _rho(guess, truth) if np.ptp(guess) > 0 else None})
    full = Ridge(alpha=1.0).fit((crit - crit.mean(0)) / (crit.std(0) + 1e-9), stars)
    return {"books": len(rows), "models": result, "weights": {k: float(c) for k, c in zip(KEYS, full.coef_)},
            "means": {k: float(v) for k, v in zip(KEYS, crit.mean(0))}}


def _online(rows):
    return np.array([((b.get("hc") or {}).get("rating") or np.nan) if ((b.get("hc") or {}).get("ratings") or 0) >= 10
                     else np.nan for b in rows], dtype=float)


def flag_test(books, flags, splits=SPLITS):
    """Red flags as a penalty: books in reading order, each time learned only from the books before. The estimate
    from the online rating (as today); for a flagged book minus the gap flagged books had before (their stars below
    that estimate, on average; only with MIN_FLAGGED of them, and only a gap downwards).
    → {"books", "flagged", "models", "penalty", "per_flag", "reviews"} or {"books": n} if too few"""
    from sklearn.linear_model import Ridge
    from sklearn.model_selection import TimeSeriesSplit
    rows = [b for b in books if flags.get(b["key"])]
    if len(rows) < MIN_BOOKS:
        return {"books": len(rows)}
    stars = np.array([float(b["stars"]) for b in rows])
    flagged = np.array([any(flags[b["key"]].get(k) for k in FLAG_KEYS) for b in rows])
    online = _online(rows)
    has_online = np.isfinite(online)
    out = {"Online-Bewertung (heute)": ([], []), "Online + Abzug bei roten Tüchern": ([], [])}
    for train, test in TimeSeriesSplit(n_splits=splits).split(stars):
        fill = np.nanmean(online[train][has_online[train]]) if has_online[train].any() else 3.8
        X = np.where(np.isfinite(online), online, fill)[:, None]
        model = Ridge(alpha=1.0).fit(X[train], stars[train])
        gap = stars[train] - model.predict(X[train])
        before = flagged[train]
        penalty = min(0.0, float(gap[before].mean())) if before.sum() >= MIN_FLAGGED else 0.0
        base = np.clip(model.predict(X[test]), 1, 5)
        for name, guess in (("Online-Bewertung (heute)", base),
                            ("Online + Abzug bei roten Tüchern", np.clip(base + penalty * flagged[test], 1, 5))):
            out[name][0].append(np.abs(guess - stars[test]))
            out[name][1].append((guess, stars[test]))
    models = []
    for name, (errors, pairs) in out.items():
        guess = np.concatenate([g for g, _ in pairs])
        truth = np.concatenate([t for _, t in pairs])
        models.append({"name": name, "error": float(np.concatenate(errors).mean()),
                       "rho": _rho(guess, truth) if np.ptp(guess) > 0 else None})
    X = np.where(has_online, online, np.nanmean(online) if has_online.any() else 3.8)[:, None]
    gap = stars - Ridge(alpha=1.0).fit(X, stars).predict(X)
    per_flag = []
    for k, name, _q in FLAGS:
        mask = np.array([bool(flags[b["key"]].get(k)) for b in rows])
        per_flag.append({"key": k, "name": name, "books": int(mask.sum()),
                         "stars": float(stars[mask].mean()) if mask.any() else None,
                         "gap": float(gap[mask].mean()) if mask.any() else None})
    return {"books": len(rows), "flagged": int(flagged.sum()), "models": models,
            "penalty": float(gap[flagged].mean()) if flagged.any() else None,
            "others": float(stars[~flagged].mean()) if (~flagged).any() else None,
            "per_flag": per_flag, "reviews": review_check(rows, flagged)}


def _critical(b):
    notes = b.get("review_notes") or {}
    return (b.get("tone") or 0) < 0 or bool(notes.get("k"))


def review_check(rows, flagged):
    """Your reviews as the check: share of reviewed books whose review is critical (critical tone or something
    criticised), flagged vs not flagged."""
    def share(mask):
        reviewed = [b for b, m in zip(rows, mask) if m and (b.get("review_length") or 0) > 0]
        return {"reviewed": len(reviewed), "critical": sum(1 for b in reviewed if _critical(b))}
    return {"flagged": share(flagged), "others": share(~flagged)}


def run(inp, d1=d1_real, now=None, sleep=time.sleep):
    """→ dict for report()"""
    now = now or int(time.time() * 1000)
    if d1(TABLE) is None:
        return {"error": "keine Datenbank"}
    books = rated(inp)
    descriptions = briefs(d1)
    found, costs = fetch(books, d1, now, sleep=sleep, descriptions=descriptions)
    unknown = sum(1 for b in books if b["key"] in found and not found[b["key"]])
    flags, flag_costs = fetch(books, d1, now, sleep=sleep, descriptions=descriptions, at_most=FLAG_PER_RUN, flags=True)
    named = [b for b in books[::-1] if any((flags.get(b["key"]) or {}).values())]
    return {"profile": inp.get("profile", "?"), "costs": costs, "books": len(books),
            "done": sum(1 for b in books if b["key"] in found), "unknown": unknown, "test": star_test(books, found),
            "examples": [{"title": b["title"], "stars": b["stars"], **found[b["key"]]} for b in books[::-1]
                         if found.get(b["key"])][:8],
            "flags": {"costs": flag_costs, "done": sum(1 for b in books if b["key"] in flags),
                      "unknown": sum(1 for b in books if b["key"] in flags and not flags[b["key"]]),
                      "test": flag_test(books, flags),
                      "flagged": [{"title": b["title"], "stars": b["stars"], "flags": [k for k in FLAG_KEYS if flags[b["key"]].get(k)],
                                   "critique": list((b.get("review_notes") or {}).get("k") or []), "tone": b.get("tone") or 0,
                                   "haltung": (found.get(b["key"]) or {}).get("haltung")}
                                  for b in named][:FLAGGED_SHOWN]}}


def _c(value, places=2):
    return "–" if value is None else f"{value:.{places}f}".replace(".", ",")


def report(t):
    """German report part (Discord)"""
    if not t:
        return []
    z = ["## Test: Deine Kriterien (nur Bericht, nicht in der App)", ""]
    if t.get("error"):
        return z + [f"Abgebrochen: {t['error']}", ""]
    c = t["costs"]
    z += [f"Profil {t['profile']}: {t['done']} von {t['books']} bewerteten Büchern mit Kriterien "
          f"({t['unknown']} kennt die KI nicht). Heute {c['asked']} Bücher in {c['calls']} Anfragen (nur Gemini)"
          + (f". Fehler: {c['error']}" if c.get("error") else "."), ""]
    if t.get("examples"):
        z += ["**Zum Gegenlesen** (deine letzten):", "",
              "| Buch | du | " + " | ".join(name for _, name, *_ in CRITERIA) + " |", "|---" * (len(CRITERIA) + 2) + "|"]
        for e in t["examples"]:
            z.append(f"| {e['title']} | {_c(e['stars'], 1)} | " + " | ".join(str(e[k]) for k in KEYS) + " |")
        z.append("")
    s = t.get("test") or {}
    if not s.get("models"):
        return z + [f"**Sterne-Test:** wartet, bis {MIN_BOOKS} Bücher Kriterien haben (jetzt {s.get('books', 0)}).", ""] \
            + flag_report(t.get("flags"))
    z += [f"**Sterne-Test** ({s['books']} Bücher, jedes Mal nur aus den Büchern davor gelernt). Kleiner daneben und "
          "größere Reihenfolge = besser.", "", "| Schätzung aus | daneben | Reihenfolge |", "|---|---|---|"]
    for m in sorted(s["models"], key=lambda m: m["error"]):
        z.append(f"| {m['name']} | {_c(m['error'])} ★ | {_c(m['rho'])} |")
    today = next(m for m in s["models"] if m["name"].startswith("Online-Bewertung"))
    best = next(m for m in s["models"] if m["name"] == "Online + Kriterien")
    gain = today["error"] - best["error"]
    verdict = ("die Kriterien helfen deutlich" if gain >= 0.05 else "die Kriterien helfen etwas" if gain >= 0.02
               else "die Kriterien helfen nicht")
    z += ["", f"Ergebnis: {verdict} ({_c(gain)} ★ weniger daneben).",
          "Gewicht je Kriterium (Sterne je Standardabweichung, alle Bücher): "
          + ", ".join(f"{name} {'+' if s['weights'][k] >= 0 else ''}{_c(s['weights'][k])}" for k, name, *_ in CRITERIA), ""]
    return z + flag_report(t.get("flags"))


def _signed(value):
    return "–" if value is None else ("+" if value >= 0 else "") + _c(value)


def flag_report(f):
    if not f:
        return []
    c = f["costs"]
    z = ["### Rote Tücher (Ja/Nein, als Abzug)", "",
         f"{f['done']} Bücher gefragt ({f['unknown']} kennt die KI nicht sicher). Heute {c['asked']} Bücher in "
         f"{c['calls']} Anfragen" + (f". Fehler: {c['error']}" if c.get("error") else "."), ""]
    t = f.get("test") or {}
    if not t.get("models"):
        return z + [f"**Test:** wartet, bis {MIN_BOOKS} Bücher Antworten haben (jetzt {t.get('books', 0)}).", ""]
    z += [f"{t['flagged']} von {t['books']} Büchern mit mindestens einem roten Tuch: im Schnitt "
          f"{_signed(t['penalty'])} ★ gegenüber der Online-Schätzung."]
    z += [f"- {p['name']}: {p['books']} Bücher" + (f", deine Sterne {_c(p['stars'], 1)}, {_signed(p['gap'])} ★ gegenüber Online"
                                                  if p["books"] else "") for p in t["per_flag"]]
    r = t["reviews"]
    def share(x):
        return f"{x['critical']} von {x['reviewed']}" + (f" ({round(100 * x['critical'] / x['reviewed'])} %)" if x["reviewed"] else "")
    z += ["", f"Gegen deine Rezensionen: kritisch bei markierten Büchern {share(r['flagged'])}, "
          f"bei den anderen {share(r['others'])}.", "",
          "| Schätzung aus | daneben | Reihenfolge |", "|---|---|---|"]
    for m in sorted(t["models"], key=lambda m: m["error"]):
        z.append(f"| {m['name']} | {_c(m['error'])} ★ | {_c(m['rho'])} |")
    by = {m["name"]: m for m in t["models"]}
    gain = by["Online-Bewertung (heute)"]["error"] - by["Online + Abzug bei roten Tüchern"]["error"]
    verdict = "der Abzug hilft" if gain >= 0.02 else "der Abzug hilft nicht"
    z += ["", f"Ergebnis: {verdict} ({_c(gain)} ★ weniger daneben).", ""]
    if f.get("flagged"):
        names = {k: name for k, name, _q in FLAGS}
        z += ["**Markiert, zum Gegenlesen:**", "", "| Buch | du | rotes Tuch | Haltung (1–5) | deine Kritik |", "|---|---|---|---|---|"]
        for e in f["flagged"]:
            said = " ".join(filter(None, [", ".join(e["critique"]), "(Ton kritisch)" if e["tone"] < 0 else ""]))
            z.append(f"| {e['title']} | {_c(e['stars'], 1)} | {', '.join(names[k] for k in e['flags'])} | "
                     f"{e['haltung'] if e['haltung'] is not None else '–'} | {said or '–'} |")
        z.append("")
    return z
