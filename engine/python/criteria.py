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


def fetch(books, d1, now, ask=ai.ask_all, sleep=time.sleep, descriptions=None, at_most=PER_RUN):
    """→ ({key: {criterion: value} or {}}, costs). Known answers from D1, only new books are asked (newest first)."""
    from lookup import read, write   # lookup imports a lot: only when needed
    costs = {"asked": 0, "calls": 0, "error": None}
    stored = {}
    for k, z in read(d1, "choice_test", "key", [PREFIX + b["key"] for b in books], "key, data").items():
        try:
            stored[k[len(PREFIX):]] = json.loads(z["data"])
        except (TypeError, ValueError):
            pass
    todo = [b for b in reversed(books) if b["key"] not in stored][:at_most]
    if todo and descriptions:
        texts = descriptions([b["key"] for b in todo])
        todo = [{**b, "description": texts.get(b["key"], "")} for b in todo]
    for i in range(0, len(todo), BATCH):
        batch = todo[i:i + BATCH]
        try:
            text, provider, _model = ask(question(batch), schema(), providers=("gemini",))
        except Exception as error:
            costs["error"] = short_error(error)
            break
        costs["calls"] += 1
        costs["asked"] += len(batch)
        answers = read_answer(text, [b["title"] for b in batch])
        done = [b["key"] for j, b in enumerate(batch, 1) if j in answers]
        for j, b in enumerate(batch, 1):
            if j in answers:
                stored[b["key"]] = answers[j]
        write(d1, "INSERT OR REPLACE INTO choice_test", ["key", "data", "checked"],
              [[PREFIX + k, json.dumps(stored[k]), now] for k in done])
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


def run(inp, d1=d1_real, now=None, sleep=time.sleep):
    """→ dict for report()"""
    now = now or int(time.time() * 1000)
    if d1(TABLE) is None:
        return {"error": "keine Datenbank"}
    books = rated(inp)
    found, costs = fetch(books, d1, now, sleep=sleep, descriptions=briefs(d1))
    unknown = sum(1 for b in books if b["key"] in found and not found[b["key"]])
    return {"profile": inp.get("profile", "?"), "costs": costs, "books": len(books),
            "done": sum(1 for b in books if b["key"] in found), "unknown": unknown, "test": star_test(books, found),
            "examples": [{"title": b["title"], "stars": b["stars"], **found[b["key"]]} for b in books[::-1]
                         if found.get(b["key"])][:8]}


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
        return z + [f"**Sterne-Test:** wartet, bis {MIN_BOOKS} Bücher Kriterien haben (jetzt {s.get('books', 0)}).", ""]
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
    return z
