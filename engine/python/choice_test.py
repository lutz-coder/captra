"""Test for the report only (not in the app): how you pick your next book, after studies on reading choice.

  1. Fine themes: the fixed theme list (themes.py) is coarse ("Partnerschaft"). Here the AI names 2–4 concrete
     themes per book in its own words, with the angle or tone ("toxische Partnerschaft", "afghanische Geschichte,
     kritisch", "leichte Liebesgeschichte"). Free words cannot be compared letter by letter, so every theme gets an
     embedding: "toxische Beziehung" and "missbräuchliche Ehe" end up close.
  2. Phase test: is your next book close to your last 3? Once by the book DNA axes (like the lane "phase" today),
     by the fixed themes, by the fine themes and by axes + fine themes together. Measured as the place of the book
     you really read next among the other books of the sample (0.5 = chance).
  3. Rating spread: Hardcover's star distribution per book. Does the spread say anything about your stars,
     beyond the online average (studies: averages hide polarising books)?
  4. 5★ against 1★: for a few books with a large spread, what fans praise and what critics dislike (from
     Hardcover reviews, summed up in one sentence each).

Costs are kept small: only the largest profile, only your last SAMPLE books, answers kept in D1 (table
choice_test), so every book is asked only once. Which AI may do what: AI_FOR.
Runs only with ENGINE_CHOICE_TEST=1 (engine.yml, not the demo).
"""

import json
import os
import time

import numpy as np
from scipy.stats import spearmanr

import ai
from connection import d1 as d1_real, gemini_embeddings, hardcover
from features import read_date

SAMPLE = 60              # your last this many read books (with a read date) get fine themes
LAST = 3                 # "phase" = close to your last this many books (like time_travel.PHASE)
BATCH = 15               # books per AI question
DESCRIPTION_CHARS = 300  # this much of the brief goes into the question
SPREAD_BOOKS = 400       # spread: your last this many rated books with a Hardcover id (no AI, one request per 100)
MIN_DISTRIBUTION = 20    # only books with at least this many ratings in the distribution
CONTRAST_BOOKS = 4       # 5★ against 1★ for this many books (the largest spread among the sample)
REVIEWS = 3              # this many reviews per side
REVIEW_CHARS = 600
TOP = 0.1                # "hit" = the next book is among the closest 10 % of the sample

# Which AI may do what. Fine themes need knowledge of the book: Gemini only (Groq's models invent more).
# The 5★/1★ summary only reads the reviews it is given: Groq is enough and saves the Gemini quota.
AI_FOR = {"fine_themes": ("gemini",), "review_contrast": ("groq",)}

TABLE = "CREATE TABLE IF NOT EXISTS choice_test (key TEXT PRIMARY KEY, data TEXT NOT NULL, checked INTEGER NOT NULL)"


def enabled(env=None):
    return (os.environ if env is None else env).get("ENGINE_CHOICE_TEST") == "1"


# ------------------------------------------------------------ Sample

def sample(inp, size=SAMPLE):
    """Your last read books with stars and a read date, in reading order."""
    books = [b for b in inp["books"] if b.get("key") and b.get("stars") is not None and read_date(b)]
    return sorted(books, key=read_date)[-size:]


# ------------------------------------------------------------ 1. Fine themes

def question(books):
    rows = []
    for i, b in enumerate(books, 1):
        text = " ".join(str(b.get("description") or "").split())
        extra = f" [Inhalt: {text[:DESCRIPTION_CHARS]}]" if text else ""
        rows.append(f"{i}. \"{b['title']}\" – {b.get('author') or 'unbekannt'}{extra}")
    return f"""Du bist eine erfahrene Buchhändlerin. Nenne für jedes Buch, worum es konkret geht.

"n": Nummer aus der Liste, "t": der Titel genau so, wie er in der Liste steht
"k": 1 = du kennst das Buch sicher. 2 = du kennst es nicht sicher, aber in [eckigen Klammern] steht eine Inhaltsangabe: dann nur daraus.
     0 = weder noch, dann nichts weiter ausfüllen.
"th": 2 bis 4 konkrete Themen auf Deutsch, das wichtigste zuerst, je 2 bis 6 Wörter. Mit Blickwinkel oder Ton, so konkret,
      dass man zwei Bücher damit unterscheiden kann. Gut: "toxische Partnerschaft", "afghanische Geschichte, kritisch",
      "leichte Liebesgeschichte", "Aufwachsen in Armut auf dem Land". Zu grob: "Liebe", "Familie", "Geschichte".
      Keine Spoiler (kein Ende, keine Wendungen).

Bücher:
{chr(10).join(rows)}"""


def schema():
    text = {"type": "STRING"}
    return {"type": "ARRAY", "items": {"type": "OBJECT", "required": ["n", "t", "k"], "properties": {
        "n": {"type": "INTEGER"}, "t": text, "k": {"type": "INTEGER"},
        "th": {"type": "ARRAY", "items": text, "maxItems": 4}}}}


def read_themes(text, titles):
    """→ {number: [themes]} ([] = the AI does not know the book)"""
    out = {}
    for e in ai.entries(text):
        n = ai._whole(e.get("n"))
        if not (1 <= n <= len(titles)) or not ai.same_title(e.get("t"), titles[n - 1]):
            continue
        if ai._whole(e.get("k")) not in (1, 2):
            out[n] = []
            continue
        themes = []
        for t in e.get("th") or []:
            t = " ".join(str(t).split())[:60]
            if t and t.lower() not in (x.lower() for x in themes):
                themes.append(t)
        out[n] = themes[:4]
    return out


def _vector(v):
    v = np.asarray(v, dtype=float)
    n = np.linalg.norm(v)
    return v / n if n else None


def fine_themes(books, d1, now, ask=ai.ask_all, embed=gemini_embeddings, sleep=time.sleep, descriptions=None):
    """→ ({key: {"themes": [...], "vectors": [...]}}, costs). Known answers from D1, only new books are asked."""
    from lookup import read, write   # lookup imports a lot: only when needed
    costs = {"asked": 0, "calls": 0, "embedded": 0, "error": None}
    keys = [f"fine:{b['key']}" for b in books]
    stored = {}
    for k, z in read(d1, "choice_test", "key", keys, "key, data").items():
        try:
            stored[k[5:]] = json.loads(z["data"])
        except (TypeError, ValueError):
            pass
    todo = [b for b in books if b["key"] not in stored]
    if todo and descriptions:
        texts = descriptions([b["key"] for b in todo])
        todo = [{**b, "description": texts.get(b["key"], "")} for b in todo]
    for i in range(0, len(todo), BATCH):
        batch = todo[i:i + BATCH]
        try:
            text, provider, _model = ask(question(batch), schema(), providers=AI_FOR["fine_themes"])
        except Exception as error:
            costs["error"] = str(error)[:200]
            break
        costs["calls"] += 1
        costs["asked"] += len(batch)
        answers = read_themes(text, [b["title"] for b in batch])
        new = {b["key"]: answers[j] for j, b in enumerate(batch, 1) if j in answers}
        flat = [t for themes in new.values() for t in themes]
        vectors = []
        try:
            for s in range(0, len(flat), 100):   # batchEmbedContents takes at most 100 texts
                _m, part = embed(flat[s:s + 100])
                vectors += part or []
            costs["embedded"] += len(flat)
        except Exception as error:
            costs["error"] = f"Embeddings: {str(error)[:180]}"
            break
        if len(vectors) != len(flat):
            costs["error"] = "Embeddings: keine Antwort"
            break
        rows, at = [], 0
        for key, themes in new.items():
            entry = {"themes": themes, "vectors": [[round(x, 4) for x in v] for v in vectors[at:at + len(themes)]]}
            at += len(themes)
            stored[key] = entry
            rows.append([f"fine:{key}", json.dumps(entry, ensure_ascii=False), now])
        write(d1, "INSERT OR REPLACE INTO choice_test", ["key", "data", "checked"], rows)
        if sleep:
            ai.wait(provider, sleep)
    return stored, costs


# ------------------------------------------------------------ 2. Phase test

def sim_axes(a, b):
    return -float(np.linalg.norm(a["axes"] - b["axes"]))


def sim_list(a, b):
    x, y = set(a["themes"]), set(b["themes"])
    return len(x & y) / len(x | y) if x | y else 0.0


def sim_fine(a, b):
    """Soft overlap: every theme of one book with its closest theme of the other, both ways, averaged."""
    m = a["fine"] @ b["fine"].T
    return float((m.max(axis=1).mean() + m.max(axis=0).mean()) / 2)


PHASE_METHODS = [("Achsen (wie die Lane heute)", [sim_axes]), ("Themen (feste Liste)", [sim_list]),
                 ("feine Themen", [sim_fine]), ("Achsen + feine Themen", [sim_axes, sim_fine])]


def _ranks(values):
    order = np.argsort(np.argsort(values, kind="stable"), kind="stable")
    return order / max(1, len(values) - 1)


def phase_test(seq, last=LAST):
    """seq: books in reading order with "axes" (array), "themes" (list), "fine" (matrix, one row per theme).
    For every book after the first `last`: where does the book you read next stand among all other books of the
    sample, by closeness to your last `last` books? → {"books", "steps", "methods": [{name, place, hits}]}"""
    seq = [e for e in seq if e.get("axes") is not None and e.get("fine") is not None and len(e["fine"])]
    if len(seq) < last + 10:
        return {"books": len(seq), "steps": 0, "methods": []}
    result = {name: {"place": [], "hits": 0} for name, _ in PHASE_METHODS}
    steps = 0
    for i in range(last, len(seq)):
        recent = seq[i - last:i]
        pool = [e for j, e in enumerate(seq) if not (i - last <= j < i)]
        target = next(j for j, e in enumerate(pool) if e is seq[i])
        steps += 1
        for name, sims in PHASE_METHODS:
            score = sum(_ranks(np.array([max(s(e, r) for r in recent) for e in pool])) for s in sims)
            others = np.delete(score, target)
            place = (np.sum(others < score[target]) + 0.5 * np.sum(others == score[target])) / len(others)
            result[name]["place"].append(place)
            result[name]["hits"] += place >= 1 - TOP
    return {"books": len(seq), "steps": steps, "methods": [
        {"name": name, "place": float(np.mean(r["place"])), "hits": r["hits"] / steps} for name, r in result.items()]}


# ------------------------------------------------------------ 3. Spread

def distribution(raw):
    """Hardcover's ratings_distribution (format not documented) → {stars: count} or None.
    Understands [{"rating": 4.5, "count": 12}, …] (other key names too) and {"4.5": 12, …}."""
    if isinstance(raw, str):
        try:
            raw = json.loads(raw)
        except ValueError:
            return None
    out = {}
    if isinstance(raw, dict):
        for k, v in raw.items():
            try:
                out[float(k)] = float(v)
            except (TypeError, ValueError):
                return None
    elif isinstance(raw, list):
        for d in raw:
            if not isinstance(d, dict):
                return None
            stars = next((d[k] for k in ("rating", "stars", "score", "value") if k in d), None)
            count = next((d[k] for k in ("count", "ratings", "total", "ratings_count") if k in d), None)
            try:
                out[float(stars)] = float(count)
            except (TypeError, ValueError):
                return None
    else:
        return None
    return {k: v for k, v in out.items() if 0 < k <= 5 and v >= 0} or None


def spread_of(dist):
    """→ {n, mean, sd, low (share ≤ 2★), high (share ≥ 4.5★)}"""
    n = sum(dist.values())
    if not n:
        return None
    stars = np.array(list(dist.keys()))
    counts = np.array(list(dist.values()))
    mean = float((stars * counts).sum() / n)
    return {"n": int(n), "mean": mean, "sd": float(np.sqrt((counts * (stars - mean) ** 2).sum() / n)),
            "low": float(counts[stars <= 2].sum() / n), "high": float(counts[stars >= 4.5].sum() / n)}


DISTRIBUTION_QUERY = "query ($ids: [Int!]) { books(where: {id: {_in: $ids}}) { id ratings_distribution } }"


def fetch_spread(ids, ask=hardcover):
    """Hardcover id → spread, one request per 100 books. → ({id: spread}, sample of the raw format or None)"""
    out, raw_sample = {}, None
    for i in range(0, len(ids), 100):
        for b in (ask(DISTRIBUTION_QUERY, {"ids": ids[i:i + 100]}) or {}).get("books") or []:
            dist = distribution(b.get("ratings_distribution"))
            if dist is None:
                raw_sample = raw_sample or str(b.get("ratings_distribution"))[:120]
                continue
            s = spread_of(dist)
            if s and s["n"] >= MIN_DISTRIBUTION:
                out[int(b["id"])] = s
    return out, raw_sample


def _hc_id(b):
    try:
        return int((b.get("hc") or {}).get("id") or 0)
    except (TypeError, ValueError):
        return 0


def spread_test(books, spreads):
    """books: your rated books (stars, hc.id). Does the spread say anything about your stars? → dict"""
    rows = [(b, spreads[_hc_id(b)]) for b in books if _hc_id(b) in spreads]
    if len(rows) < 20:
        return {"books": len(rows)}
    stars = np.array([float(b["stars"]) for b, _ in rows])
    mean = np.array([s["mean"] for _, s in rows])
    sd = np.array([s["sd"] for _, s in rows])
    rest = stars - mean - float(np.mean(stars - mean))   # your stars beyond the online average (your offset removed)
    rho = lambda a, b: None if np.ptp(a) == 0 or np.ptp(b) == 0 else float(spearmanr(a, b).statistic)
    order = np.argsort(sd, kind="stable")
    thirds = []
    for name, part in zip(("wenig Streuung", "mittel", "viel Streuung"), np.array_split(order, 3)):
        thirds.append({"name": name, "books": len(part), "sd": float(sd[part].mean()), "stars": float(stars[part].mean()),
                       "rest": float(rest[part].mean()), "liked": float((stars[part] >= 4).mean())})
    return {"books": len(rows), "rho_stars": rho(sd, stars), "rho_rest": rho(sd, rest), "rho_mean": rho(mean, stars),
            "thirds": thirds}


# ------------------------------------------------------------ 4. 5★ against 1★

REVIEWS_QUERY = """query ($id: Int!, $limit: Int!) {
  fans: user_books(where: {book_id: {_eq: $id}, has_review: {_eq: true}, review_has_spoilers: {_eq: false}, rating: {_gte: 4.5}},
                   order_by: {likes_count: desc}, limit: $limit) { review_raw }
  critics: user_books(where: {book_id: {_eq: $id}, has_review: {_eq: true}, review_has_spoilers: {_eq: false}, rating: {_lte: 2}},
                      order_by: {likes_count: desc}, limit: $limit) { review_raw }
}"""

CONTRAST_HINT = '\n\nAntworte nur mit einem JSON-Objekt {"buecher": [ … ein Eintrag pro Buch … ]}.'


def contrast_question(books):
    parts = []
    for i, b in enumerate(books, 1):
        fans = "\n".join(f"  + {r}" for r in b["fans"])
        critics = "\n".join(f"  - {r}" for r in b["critics"])
        parts.append(f"{i}. \"{b['title']}\" – {b.get('author') or 'unbekannt'}\nBegeisterte (5 Sterne):\n{fans}\nEnttäuschte (1–2 Sterne):\n{critics}")
    return f"""Hier sind Rezensionen zu Büchern, jeweils von begeisterten und von enttäuschten Leser:innen.
Fasse für jedes Buch auf Deutsch in je einem Satz zusammen, was die Begeisterten loben und was die Enttäuschten stört.
Nur aus den Rezensionen, nichts dazuerfinden, keine Spoiler.

"n": Nummer, "t": Titel genau wie in der Liste, "fans": ein Satz, "kritik": ein Satz

{chr(10).join(parts)}"""


def contrast_schema():
    text = {"type": "STRING"}
    return {"type": "ARRAY", "items": {"type": "OBJECT", "required": ["n", "t", "fans", "kritik"], "properties": {
        "n": {"type": "INTEGER"}, "t": text, "fans": text, "kritik": text}}}


def _clean(review):
    return " ".join(str(review or "").split())[:REVIEW_CHARS]


def contrasts(books, spreads, d1, now, ask=ai.ask_all, ask_hc=hardcover):
    """For the books of the sample with the largest spread → ([{title, author, sd, fans, kritik}], costs)"""
    from lookup import read, write
    costs = {"calls": 0, "error": None}
    chosen = sorted([b for b in books if _hc_id(b) in spreads], key=lambda b: -spreads[_hc_id(b)]["sd"])[:CONTRAST_BOOKS]
    keys = {f"contrast:{_hc_id(b)}": b for b in chosen}
    stored = {}
    for k, z in read(d1, "choice_test", "key", list(keys), "key, data").items():
        try:
            stored[k] = json.loads(z["data"])
        except (TypeError, ValueError):
            pass
    todo = []
    for k, b in keys.items():
        if k in stored:
            continue
        try:
            got = ask_hc(REVIEWS_QUERY, {"id": _hc_id(b), "limit": REVIEWS}) or {}
        except Exception as error:
            costs["error"] = f"Hardcover: {str(error)[:160]}"
            break
        fans = [_clean(r.get("review_raw")) for r in got.get("fans") or [] if _clean(r.get("review_raw"))]
        critics = [_clean(r.get("review_raw")) for r in got.get("critics") or [] if _clean(r.get("review_raw"))]
        if fans and critics:
            todo.append({"key": k, "title": b["title"], "author": b.get("author", ""), "fans": fans, "critics": critics})
        else:
            stored[k] = {"none": True}
            write(d1, "INSERT OR REPLACE INTO choice_test", ["key", "data", "checked"], [[k, json.dumps(stored[k]), now]])
    if todo:
        try:
            text, _provider, _model = ask(contrast_question(todo), contrast_schema(), providers=AI_FOR["review_contrast"],
                                          groq_hint=CONTRAST_HINT)
            costs["calls"] += 1
            rows = []
            for e in ai.entries(text):
                n = ai._whole(e.get("n"))
                if 1 <= n <= len(todo) and ai.same_title(e.get("t"), todo[n - 1]["title"]):
                    entry = {"fans": " ".join(str(e.get("fans") or "").split())[:300],
                             "kritik": " ".join(str(e.get("kritik") or "").split())[:300]}
                    stored[todo[n - 1]["key"]] = entry
                    rows.append([todo[n - 1]["key"], json.dumps(entry, ensure_ascii=False), now])
            write(d1, "INSERT OR REPLACE INTO choice_test", ["key", "data", "checked"], rows)
        except Exception as error:
            costs["error"] = str(error)[:200]
    out = []
    for k, b in keys.items():
        e = stored.get(k)
        if e and not e.get("none"):
            out.append({"title": b["title"], "author": b.get("author", ""), "sd": spreads[_hc_id(b)]["sd"],
                        "stars": b["stars"], **e})
    return out, costs


# ------------------------------------------------------------ All together

def briefs(d1):
    """[key…] → {key: summary from the book brief} (for the question)"""
    from lookup import read

    def get(keys):
        out = {}
        for k, z in read(d1, "book_briefs", "key", keys, "key, data").items():
            try:
                text = json.loads(z["data"]).get("summary") or ""
            except (TypeError, ValueError):
                text = ""
            if text:
                out[k] = text
        return out
    return get


def run(inp, d1=d1_real, now=None, sleep=time.sleep):
    """The whole test for one profile → dict for report()"""
    now = now or int(time.time() * 1000)
    if d1(TABLE) is None:
        return {"error": "keine Datenbank"}
    out = {"profile": inp.get("profile", "?")}
    books = sample(inp)
    fine, out["costs"] = fine_themes(books, d1, now, sleep=sleep, descriptions=briefs(d1))
    seq = []
    for b in books:
        dna = b.get("dna") or {}
        f = fine.get(b["key"]) or {}
        vectors = [v for v in (_vector(x) for x in f.get("vectors") or []) if v is not None]
        axes = dna.get("axes")
        seq.append({"title": b["title"], "themes": dna.get("themes") or [], "fine_text": f.get("themes") or [],
                    "axes": np.asarray(axes, dtype=float) if axes and all(x is not None for x in axes) else None,
                    "fine": np.array(vectors) if vectors else None})
    out["examples"] = [{"title": e["title"], "themes": e["themes"], "fine": e["fine_text"]} for e in seq[-10:]]
    out["phase"] = phase_test(seq)
    rated = sorted([b for b in inp["books"] if b.get("stars") is not None and _hc_id(b)], key=read_date)[-SPREAD_BOOKS:]
    try:
        spreads, out["raw_format"] = fetch_spread(sorted({_hc_id(b) for b in rated}))
        out["spread"] = spread_test(rated, spreads)
        out["contrast"], out["contrast_costs"] = contrasts(books, spreads, d1, now)
    except Exception as error:
        out["spread"] = {"error": f"{type(error).__name__}: {error}"[:200]}
    return out


def _c(value, places=2):
    return "–" if value is None else f"{value:.{places}f}".replace(".", ",")


def report(t):
    """German report part (Discord)"""
    if not t:
        return []
    z = ["## Test: Wie du auswählst (nur Bericht, nicht in der App)", ""]
    if t.get("error"):
        return z + [f"Abgebrochen: {t['error']}", ""]
    c = t.get("costs") or {}
    z += [f"Profil {t['profile']}, Stichprobe: deine letzten {SAMPLE} gelesenen Bücher. KI heute: feine Themen für "
          f"{c.get('asked', 0)} Bücher ({c.get('calls', 0)} Anfragen, nur {'/'.join(AI_FOR['fine_themes'])}), "
          f"{c.get('embedded', 0)} Embeddings" + (f". Fehler: {c['error']}" if c.get("error") else "."), ""]
    if t.get("examples"):
        z += ["**Feine Themen** (deine letzten 10, zum Gegenlesen):", "", "| Buch | feste Liste | fein |", "|---|---|---|"]
        for e in t["examples"]:
            z.append(f"| {e['title']} | {', '.join(e['themes']) or '–'} | {'; '.join(e['fine']) or '–'} |")
        z.append("")
    p = t.get("phase") or {}
    if p.get("methods"):
        z += [f"**Phase-Test** ({p['steps']} Mal geprüft, {p['books']} Bücher): Wo steht das Buch, das du als Nächstes "
              f"gelesen hast, unter den anderen der Stichprobe, nach Nähe zu deinen letzten {LAST}? 50 % = Zufall. "
              f"Treffer = unter den nächsten {round(TOP * 100)} % (Zufall {round(TOP * 100)} %).", "",
              "| Nähe nach | Platz | Treffer |", "|---|---|---|"]
        for m in sorted(p["methods"], key=lambda m: -m["place"]):
            z.append(f"| {m['name']} | {round(m['place'] * 100)} % | {round(m['hits'] * 100)} % |")
        z.append("")
    elif p:
        z += [f"**Phase-Test:** noch zu wenig Bücher mit feinen Themen ({p.get('books', 0)}).", ""]
    s = t.get("spread") or {}
    if s.get("error"):
        z += [f"**Streuung:** abgebrochen ({s['error']})", ""]
    elif s.get("thirds"):
        z += [f"**Streuung der Bewertungen** ({s['books']} deiner Bücher mit Hardcover-Verteilung, ab {MIN_DISTRIBUTION} Bewertungen). "
              f"Rangkorrelation Streuung ↔ deine Sterne {_c(s['rho_stars'])}, Streuung ↔ deine Sterne über dem Online-Schnitt "
              f"{_c(s['rho_rest'])} (zum Vergleich Online-Schnitt ↔ deine Sterne {_c(s['rho_mean'])}; unter ±0,1 = nichts).", "",
              "| Bücher mit | Streuung | deine Sterne | über Online-Schnitt | gefallen (4★+) |", "|---|---|---|---|---|"]
        for d in s["thirds"]:
            z.append(f"| {d['name']} ({d['books']}) | {_c(d['sd'])} | {_c(d['stars'])} | {'+' if d['rest'] >= 0 else ''}{_c(d['rest'])} "
                     f"| {round(d['liked'] * 100)} % |")
        z.append("")
    else:
        z += [f"**Streuung:** zu wenig Bücher mit Verteilung ({s.get('books', 0)})"
              + (f", Format unbekannt: `{t['raw_format']}`" if t.get("raw_format") else "") + ".", ""]
    if t.get("contrast"):
        z += [f"**5★ gegen 1★** (Bücher der Stichprobe mit der größten Streuung, Zusammenfassung: nur {'/'.join(AI_FOR['review_contrast'])}):", ""]
        for e in t["contrast"]:
            z += [f"- **{e['title']}** ({e['author']}, Streuung {_c(e['sd'])}, du: {_c(e['stars'], 1)} ★)",
                  f"  - lieben: {e['fans']}", f"  - stört: {e['kritik']}"]
        z.append("")
    cc = t.get("contrast_costs") or {}
    if cc.get("error"):
        z += [f"5★ gegen 1★: Fehler ({cc['error']})", ""]
    return z
