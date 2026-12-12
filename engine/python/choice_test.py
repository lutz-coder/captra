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

SAMPLE = 150             # your last this many read books (with a read date) get fine themes
MIN_BOOKS = 40           # profiles with at least this many read books with stars and a date take part
FINE_PER_RUN = 300       # at most this many books get fine themes per night (all profiles), the rest the next nights
LAST = 3                 # "phase" = close to your last this many books (like time_travel.PHASE)
BATCH = 15               # books per AI question
DESCRIPTION_CHARS = 300  # this much of the brief goes into the question
SPREAD_BOOKS = 400       # spread: your last this many rated books with a Hardcover id (no AI, one request per 100)
MIN_DISTRIBUTION = 20    # only books with at least this many ratings in the distribution
CONTRAST_BOOKS = 250     # 5★ against 1★ for your last this many books with a spread (kept in D1, asked once)
CONTRAST_PER_RUN = 40    # at most this many new ones per night (Hardcover reviews + Groq), the rest the next nights
CONTRAST_BATCH = 4       # books per Groq question (each with 6 reviews)
CONTRAST_SHOWN = 4       # shown in the report: the ones with the largest spread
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


def short_error(error):
    """An error for the report: the first line, without the JSON the APIs send along"""
    text = str(error).split("{")[0].strip(" :(\n")
    return text[:160] or type(error).__name__


LIMIT_WAIT = 65   # after a 429 (limit per minute) wait this long once, then try again (like content.py)


def embed_with_wait(embed, texts, sleep):
    """→ vectors; on 429 one more try after LIMIT_WAIT seconds"""
    for attempt in range(2):
        try:
            _model, vectors = embed(texts)
            return vectors or []
        except Exception as error:
            if attempt or "429" not in str(error) or not sleep:
                raise
            sleep(LIMIT_WAIT)
    return []


def fine_themes(books, d1, now, ask=ai.ask_all, embed=gemini_embeddings, sleep=time.sleep, descriptions=None, budget=None):
    """→ ({key: {"themes": [...], "vectors": [...]}}, costs). Known answers from D1, only new books are asked
    (newest first). Themes are saved right away; their embeddings may come in a later night (limit reached)."""
    from lookup import read, write   # lookup imports a lot: only when needed
    costs = {"asked": 0, "calls": 0, "embedded": 0, "error": None}
    keys = [f"fine:{b['key']}" for b in books]
    stored = {}
    for k, z in read(d1, "choice_test", "key", keys, "key, data").items():
        try:
            stored[k[5:]] = json.loads(z["data"])
        except (TypeError, ValueError):
            pass

    def save(entries):
        write(d1, "INSERT OR REPLACE INTO choice_test", ["key", "data", "checked"],
              [[f"fine:{k}", json.dumps(stored[k], ensure_ascii=False), now] for k in entries])

    todo = [b for b in reversed(books) if b["key"] not in stored]
    if budget is not None:   # shared by all profiles of one night (run(): FINE_PER_RUN)
        todo = todo[:max(0, budget["left"])]
        budget["left"] -= len(todo)
    if todo and descriptions:
        texts = descriptions([b["key"] for b in todo])
        todo = [{**b, "description": texts.get(b["key"], "")} for b in todo]
    for i in range(0, len(todo), BATCH):
        batch = todo[i:i + BATCH]
        try:
            text, provider, _model = ask(question(batch), schema(), providers=AI_FOR["fine_themes"])
        except Exception as error:
            costs["error"] = short_error(error)
            break
        costs["calls"] += 1
        costs["asked"] += len(batch)
        answers = read_themes(text, [b["title"] for b in batch])
        for j, b in enumerate(batch, 1):
            if j in answers:
                stored[b["key"]] = {"themes": answers[j], "vectors": []}
        save([b["key"] for j, b in enumerate(batch, 1) if j in answers])
        if sleep:
            ai.wait(provider, sleep)
    # embeddings for every theme that has none yet (also from earlier nights)
    missing = [b["key"] for b in reversed(books) if b["key"] in stored and stored[b["key"]].get("themes")
               and len(stored[b["key"]].get("vectors") or []) != len(stored[b["key"]]["themes"])]
    for i in range(0, len(missing), 30):   # 30 books ≈ 100 themes = one batchEmbedContents
        part = missing[i:i + 30]
        flat = [t for k in part for t in stored[k]["themes"]]
        try:
            vectors = embed_with_wait(embed, flat, sleep)
        except Exception as error:
            costs["error"] = f"Embeddings: {short_error(error)} (kommen im nächsten Lauf)"
            break
        if len(vectors) != len(flat):
            costs["error"] = "Embeddings: keine Antwort (kommen im nächsten Lauf)"
            break
        at = 0
        for k in part:
            n = len(stored[k]["themes"])
            stored[k]["vectors"] = [[round(x, 4) for x in v] for v in vectors[at:at + n]]
            at += n
        costs["embedded"] += len(flat)
        save(part)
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


# ------------------------------------------------------------ 2b. Stars from similar books

STAR_START = 20   # the first this many books only teach
NEIGHBOURS = 8    # the closest this many earlier books


def star_test(seq):
    """Does closeness in fine themes predict your stars? For every book (from STAR_START on), only with the books
    before it: the average stars of the NEIGHBOURS closest earlier books, by fine themes, by axes, and both,
    against simply your average so far. → {"books", "methods": [{name, error, rho}]} (error in stars, rho = order)"""
    seq = [e for e in seq if e.get("stars") is not None and e.get("axes") is not None and e.get("fine") is not None and len(e["fine"])]
    if len(seq) < STAR_START + 10:
        return {"books": len(seq), "methods": []}
    methods = {"Schnitt bisher (zum Vergleich)": None, "Achsen (Buch-DNA)": [sim_axes], "feine Themen": [sim_fine],
               "Achsen + feine Themen": [sim_axes, sim_fine]}
    guesses = {name: [] for name in methods}
    truth = []
    for i in range(STAR_START, len(seq)):
        before = seq[:i]
        stars = np.array([e["stars"] for e in before])
        truth.append(seq[i]["stars"])
        for name, sims in methods.items():
            if sims is None:
                guesses[name].append(float(stars.mean()))
                continue
            score = sum(_ranks(np.array([s(seq[i], e) for e in before])) for s in sims)
            near = np.argsort(-score, kind="stable")[:NEIGHBOURS]
            guesses[name].append(float(stars[near].mean()))
    truth = np.array(truth)
    out = []
    for name, g in guesses.items():
        g = np.array(g)
        rho = None if np.ptp(g) == 0 else float(spearmanr(g, truth).statistic)
        out.append({"name": name, "error": float(np.mean(np.abs(g - truth))), "rho": rho})
    return {"books": len(seq), "steps": len(truth), "methods": out}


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
            "thirds": thirds, "estimate": estimate_test(stars, mean, sd)}


def estimate_test(stars, mean, sd, splits=5):
    """The real question: does the star estimate get better with the spread? Books in reading order; every time
    learned only from the books before (like the look-back test), checked on the next ones.
    → {"without": error, "with": error} (average stars off)"""
    from sklearn.linear_model import LinearRegression
    from sklearn.model_selection import TimeSeriesSplit
    if len(stars) < 40:
        return None
    errors = {"without": [], "with": []}
    for train, test in TimeSeriesSplit(n_splits=splits).split(stars):
        for name, X in (("without", mean[:, None]), ("with", np.column_stack([mean, sd]))):
            model = LinearRegression().fit(X[train], stars[train])
            errors[name].append(float(np.mean(np.abs(np.clip(model.predict(X[test]), 1, 5) - stars[test]))))
    return {k: float(np.mean(v)) for k, v in errors.items()}


# ------------------------------------------------------------ 4. 5★ against 1★

REVIEWS_QUERY = """query ($id: Int!, $limit: Int!) {
  fans: user_books(where: {book_id: {_eq: $id}, has_review: {_eq: true}, review_has_spoilers: {_eq: false}, rating: {_gte: 4.5}},
                   order_by: {likes_count: desc}, limit: $limit) { review_raw }
  critics: user_books(where: {book_id: {_eq: $id}, has_review: {_eq: true}, review_has_spoilers: {_eq: false}, rating: {_lte: 2}},
                      order_by: {likes_count: desc}, limit: $limit) { review_raw }
}"""

CONTRAST_HINT = '\n\nAntworte nur mit einem JSON-Objekt {"buecher": [ … ein Eintrag pro Buch … ]}.'


# What a review can praise or criticise: the same words as for your own reviews (server/review_tone.js THEMES)
ASPECTS = {"figuren": "Figuren", "sprache": "Sprache", "spannung": "Spannung", "tiefgang": "Tiefgang", "humor": "Humor",
           "ende": "Ende", "tempo": "Tempo", "atmosphaere": "Atmosphäre", "idee": "Idee", "gefuehl": "Gefühl", "welt": "Welt"}


def contrast_question(books):
    parts = []
    for i, b in enumerate(books, 1):
        fans = "\n".join(f"  + {r}" for r in b["fans"])
        critics = "\n".join(f"  - {r}" for r in b["critics"])
        parts.append(f"{i}. \"{b['title']}\" – {b.get('author') or 'unbekannt'}\nBegeisterte (5 Sterne):\n{fans}\nEnttäuschte (1–2 Sterne):\n{critics}")
    return f"""Hier sind Rezensionen zu Büchern, jeweils von begeisterten und von enttäuschten Leser:innen.
Fasse für jedes Buch auf Deutsch in je einem Satz zusammen, was die Begeisterten loben und was die Enttäuschten stört.
Nur aus den Rezensionen, nichts dazuerfinden, keine Spoiler.

"n": Nummer, "t": Titel genau wie in der Liste, "fans": ein Satz, "kritik": ein Satz,
"p": was die Begeisterten loben, "k": was die Enttäuschten stört, je 0 bis 3 nur aus diesen Wörtern: {", ".join(ASPECTS)}

{chr(10).join(parts)}"""


def contrast_schema():
    text = {"type": "STRING"}
    aspects = {"type": "ARRAY", "items": {"type": "STRING", "enum": list(ASPECTS)}, "maxItems": 3}
    return {"type": "ARRAY", "items": {"type": "OBJECT", "required": ["n", "t", "fans", "kritik"], "properties": {
        "n": {"type": "INTEGER"}, "t": text, "fans": text, "kritik": text, "p": aspects, "k": aspects}}}


def _aspects(values):
    out = []
    for v in values or []:
        v = str(v).lower().strip()
        if v in ASPECTS and v not in out:
            out.append(v)
    return out[:3]


def read_contrasts(text, titles):
    """→ {number: {fans, kritik, p, k}}"""
    out = {}
    for e in ai.entries(text):
        n = ai._whole(e.get("n"))
        if 1 <= n <= len(titles) and ai.same_title(e.get("t"), titles[n - 1]):
            out[n] = {"fans": " ".join(str(e.get("fans") or "").split())[:300],
                      "kritik": " ".join(str(e.get("kritik") or "").split())[:300],
                      "p": _aspects(e.get("p")), "k": _aspects(e.get("k"))}
    return out


def _clean(review):
    return " ".join(str(review or "").split())[:REVIEW_CHARS]


def contrasts(books, spreads, d1, now, ask=ai.ask_all, ask_hc=hardcover, sleep=time.sleep):
    """5★ against 1★ for your books with a spread (newest first, at most CONTRAST_PER_RUN new ones per night).
    → ({hc id: {title, author, stars, sd, fans, kritik, p, k, notes}}, costs)"""
    from lookup import read, write
    costs = {"calls": 0, "asked": 0, "error": None}
    chosen = [b for b in reversed(books) if _hc_id(b) in spreads][:CONTRAST_BOOKS]
    keys = {f"contrast:{_hc_id(b)}": b for b in chosen}
    stored = {}
    for k, z in read(d1, "choice_test", "key", list(keys), "key, data").items():
        try:
            stored[k] = json.loads(z["data"])
        except (TypeError, ValueError):
            pass

    def save(entries):
        write(d1, "INSERT OR REPLACE INTO choice_test", ["key", "data", "checked"],
              [[k, json.dumps(stored[k], ensure_ascii=False), now] for k in entries])

    todo = []
    for k, b in keys.items():
        if k in stored or len(todo) >= CONTRAST_PER_RUN:
            continue
        try:
            got = ask_hc(REVIEWS_QUERY, {"id": _hc_id(b), "limit": REVIEWS}) or {}
        except Exception as error:
            costs["error"] = f"Hardcover: {short_error(error)}"
            break
        fans = [_clean(r.get("review_raw")) for r in got.get("fans") or [] if _clean(r.get("review_raw"))]
        critics = [_clean(r.get("review_raw")) for r in got.get("critics") or [] if _clean(r.get("review_raw"))]
        if fans and critics:
            todo.append({"key": k, "title": b["title"], "author": b.get("author", ""), "fans": fans, "critics": critics})
        else:
            stored[k] = {"none": True}
            save([k])
    for i in range(0, len(todo), CONTRAST_BATCH):
        batch = todo[i:i + CONTRAST_BATCH]
        try:
            text, provider, _model = ask(contrast_question(batch), contrast_schema(), providers=AI_FOR["review_contrast"],
                                         groq_hint=CONTRAST_HINT)
        except Exception as error:
            costs["error"] = short_error(error)
            break
        costs["calls"] += 1
        costs["asked"] += len(batch)
        answers = read_contrasts(text, [b["title"] for b in batch])
        for j, b in enumerate(batch, 1):
            if j in answers:
                stored[b["key"]] = answers[j]
        save([b["key"] for j, b in enumerate(batch, 1) if j in answers])
        if sleep:
            ai.wait(provider, sleep)
    out = {}
    for k, b in keys.items():
        e = stored.get(k)
        if e and not e.get("none"):
            out[_hc_id(b)] = {"title": b["title"], "author": b.get("author", ""), "sd": spreads[_hc_id(b)]["sd"],
                              "mean": spreads[_hc_id(b)]["mean"], "stars": float(b["stars"]),
                              "notes": b.get("review_notes") or {}, "p": [], "k": [], **e}
    return out, costs


def aspect_test(found, all_notes):
    """Do the critics' complaints predict your stars, when they are what YOU often criticise in your reviews?
    Your profile = how often you criticise (praise) each aspect in your other reviews (this book left out).
    Score = sum of your shares for the critics' (fans') aspects. Compared with your stars beyond the online average."""
    items = list(found.values())
    if len(items) < 20:
        return {"books": len(items)}
    count = {"k": {}, "p": {}}
    all_notes = [n for n in all_notes if n and (n.get("p") or n.get("k"))]   # all your reviews, not only these books
    reviewed = len(all_notes)
    for n in all_notes:
        for side in ("k", "p"):
            for a in n.get(side) or []:
                count[side][a] = count[side].get(a, 0) + 1
    if reviewed < 10:
        return {"books": len(items), "reviewed": reviewed}
    stars = np.array([e["stars"] for e in items])
    rest = stars - np.array([e["mean"] for e in items])
    rest = rest - rest.mean()

    def score(e, mine, theirs):
        own = e["notes"].get(mine) or []
        return sum((count[mine].get(a, 0) - (a in own)) / max(1, reviewed - 1) for a in e[theirs])

    critics = np.array([score(e, "k", "k") for e in items])
    fans = np.array([score(e, "p", "p") for e in items])
    rho = lambda a, b: None if np.ptp(a) == 0 or np.ptp(b) == 0 else float(spearmanr(a, b).statistic)
    top = sorted(count["k"], key=lambda a: -count["k"][a])[:3]
    hit = np.array([any(a in top for a in e["k"]) for e in items])
    return {"books": len(items), "reviewed": reviewed, "rho_critics": rho(critics, rest), "rho_fans": rho(fans, rest),
            "top_critique": [ASPECTS[a] for a in top],
            "top_praise": [ASPECTS[a] for a in sorted(count["p"], key=lambda a: -count["p"][a])[:3]],
            "hit": {"books": int(hit.sum()), "rest": float(rest[hit].mean()) if hit.any() else None},
            "miss": {"books": int((~hit).sum()), "rest": float(rest[~hit].mean()) if (~hit).any() else None}}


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


def eligible(inp):
    return len(sample(inp, size=10 ** 6)) >= MIN_BOOKS


def run(inp, d1=d1_real, now=None, sleep=time.sleep, full=True, budget=None):
    """The whole test for one profile → dict for report(). full: also spread, 5★ against 1★ and reviews
    (Hardcover requests, only for the largest profile); otherwise fine themes, phase and stars only."""
    now = now or int(time.time() * 1000)
    if d1(TABLE) is None:
        return {"error": "keine Datenbank"}
    out = {"profile": inp.get("profile", "?"), "full": full}
    books = sample(inp)
    fine, out["costs"] = fine_themes(books, d1, now, sleep=sleep, descriptions=briefs(d1), budget=budget)
    seq = []
    for b in books:
        dna = b.get("dna") or {}
        f = fine.get(b["key"]) or {}
        vectors = [v for v in (_vector(x) for x in f.get("vectors") or []) if v is not None]
        axes = dna.get("axes")
        seq.append({"title": b["title"], "stars": b.get("stars"), "themes": dna.get("themes") or [], "fine_text": f.get("themes") or [],
                    "axes": np.asarray(axes, dtype=float) if axes and all(x is not None for x in axes) else None,
                    "fine": np.array(vectors) if vectors else None})
    out["examples"] = [{"title": e["title"], "themes": e["themes"], "fine": e["fine_text"]} for e in seq[-10:]]
    out["phase"] = phase_test(seq)
    out["stars"] = star_test(seq)
    if not full:
        return out
    rated = sorted([b for b in inp["books"] if b.get("stars") is not None and _hc_id(b)], key=read_date)[-SPREAD_BOOKS:]
    try:
        spreads, out["raw_format"] = fetch_spread(sorted({_hc_id(b) for b in rated}))
        out["spread"] = spread_test(rated, spreads)
        found, out["contrast_costs"] = contrasts(rated, spreads, d1, now, sleep=sleep)
        out["contrast_count"] = len(found)
        out["contrast"] = sorted(found.values(), key=lambda e: -e["sd"])[:CONTRAST_SHOWN]
        out["aspects"] = aspect_test(found, [b.get("review_notes") for b in inp["books"] if b.get("stars") is not None])
    except Exception as error:
        out["spread"] = {"error": f"{type(error).__name__}: {short_error(error)}"[:200]}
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
    z += [f"Profil {t['profile']}, Stichprobe: die letzten {SAMPLE} gelesenen Bücher. KI heute: feine Themen für "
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
    st = t.get("stars") or {}
    if st.get("methods"):
        z += [f"**Sterne aus ähnlichen Büchern** ({st['steps']} Bücher, jedes nur mit den Büchern davor): Schnitt der "
              f"{NEIGHBOURS} nächsten früheren Bücher. Kleiner daneben und größere Reihenfolge = besser.", "",
              "| Nähe nach | daneben | Reihenfolge |", "|---|---|---|"]
        for m in sorted(st["methods"], key=lambda m: m["error"]):
            z.append(f"| {m['name']} | {_c(m['error'])} | {_c(m['rho'])} |")
        z.append("")
    if not t.get("full", True):
        return z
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
        est = s.get("estimate")
        if est:
            z += [f"**Sterne-Schätzung mit Streuung?** Jeweils nur aus den Büchern davor gelernt: nur Online-Schnitt "
                  f"{_c(est['without'])} Sterne daneben, Online-Schnitt + Streuung {_c(est['with'])} "
                  f"({'besser' if est['with'] < est['without'] - 0.02 else 'schlechter' if est['with'] > est['without'] + 0.02 else 'kein Unterschied'}).", ""]
    else:
        z += [f"**Streuung:** zu wenig Bücher mit Verteilung ({s.get('books', 0)})"
              + (f", Format unbekannt: `{t['raw_format']}`" if t.get("raw_format") else "") + ".", ""]
    if t.get("contrast"):
        cc = t.get("contrast_costs") or {}
        z += [f"**5★ gegen 1★** ({t.get('contrast_count', 0)} von {CONTRAST_BOOKS} deiner Bücher fertig, heute {cc.get('asked', 0)} neu in "
              f"{cc.get('calls', 0)} Anfragen, nur {'/'.join(AI_FOR['review_contrast'])}; hier die mit der größten Streuung):", ""]
        for e in t["contrast"]:
            z += [f"- **{e['title']}** ({e['author']}, Streuung {_c(e['sd'])}, du: {_c(e['stars'], 1)} ★)",
                  f"  - lieben: {e['fans']}", f"  - stört: {e['kritik']}"]
        z.append("")
    cc = t.get("contrast_costs") or {}
    if cc.get("error"):
        z += [f"5★ gegen 1★: Fehler ({cc['error']})", ""]
    a = t.get("aspects") or {}
    if a.get("rho_critics") is not None or a.get("rho_fans") is not None:
        h, m = a["hit"], a["miss"]
        z += [f"**Kritik der anderen ↔ deine Rezensionen** ({a['books']} Bücher, {a['reviewed']} mit deiner Rezension). "
              f"Was du oft kritisierst: {', '.join(a['top_critique']) or '–'}; oft lobst: {', '.join(a['top_praise']) or '–'}.", "",
              f"- Enttäuschte bemängeln, was du oft kritisierst ↔ deine Sterne über dem Online-Schnitt: {_c(a['rho_critics'])} "
              f"(erwartet: negativ)",
              f"- Begeisterte loben, was du oft lobst ↔ deine Sterne über dem Online-Schnitt: {_c(a['rho_fans'])} (erwartet: positiv)",
              f"- Kritik trifft einen deiner 3 Top-Kritikpunkte: {h['books']} Bücher, du im Schnitt {_c(h['rest'])} ★ "
              f"über/unter Online · sonst {m['books']} Bücher, {_c(m['rest'])} ★ (unter ±0,1 = nichts)", ""]
    elif a:
        z += [f"**Kritik der anderen ↔ deine Rezensionen:** noch zu wenig ({a.get('books', 0)} Bücher, "
              f"{a.get('reviewed', 0)} mit deiner Rezension).", ""]
    return z
