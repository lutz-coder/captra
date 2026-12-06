"""Book DNA, second round: themes, setting in time, narrative form and original language.

The eight axes and the tags say how a book reads, but hardly what it is about ("politisch" for
A Bend in the River). So every book with a brief gets a second, small question:
  - "th": 1 to 4 themes from a fixed list (THEMES), so they can be compared between books
  - "z": when the story is set (ERAS), "p": who tells it (POVS), "ol": original language (ISO 639-1)
  - "a"/"s": axes and tags, but only used where the book has no valid book DNA yet

Less known books: the Hardcover (or Google Books) description goes along. Then the AI does not have to know
the book, it only has to read: "k": 2 = "only from the description". If it still knows nothing and there is no
description, Gemini may look the book up with Google Search (GROUNDED_PER_RUN, small free quota).

The answers are merged into the book DNA (table book_dna): {"themes": [...], "era": "...", "pov": "...",
"lang": "..", "v": 2}. Existing axes and tags stay; "v": 2 marks a book as done.
"""

import json
import os
import re

import ai
from connection import GEMINI, _models, _post, gemini_ready

VERSION = 2
PER_RUN = 300            # at most this many books per night (your books first, then the stock)
BATCH = 15
GROUNDED_PER_RUN = 20    # Google Search through Gemini: only for books the AI does not know and without description
RETRY_DAYS = 30          # unknown without description: ask again after this many days
DESCRIPTION_CHARS = 600
DAY_MS = 24 * 3600 * 1000

THEMES = [
    "Kolonialismus", "Exil und Migration", "Krieg", "Holocaust", "Diktatur und Unterdrückung", "Politik und Macht",
    "Klasse und Armut", "Rassismus", "Geschlechterrollen", "Queerness", "Familie", "Mutterschaft", "Kindheit",
    "Erwachsenwerden", "Freundschaft", "Liebe", "Ehe und Untreue", "Einsamkeit", "Trauer und Verlust", "Tod",
    "Krankheit", "Psychische Gesundheit", "Sucht", "Gewalt und Trauma", "Schuld und Moral", "Identität", "Erinnerung",
    "Religion und Glaube", "Sinnsuche und Philosophie", "Kunst und Kreativität", "Literatur und Schreiben",
    "Natur und Umwelt", "Klimawandel", "Technik und KI", "Wissenschaft", "Geschichte", "Reise und Abenteuer",
    "Überleben", "Verbrechen und Justiz", "Arbeit und Beruf", "Geld und Wirtschaft", "Stadt und Land", "Heimat",
    "Tiere", "Magie", "Mythen und Sagen", "Zukunft und Dystopie", "Gesellschaftssatire", "Sport", "Essen",
]
ERAS = ["vor 500", "500–1500", "1500–1800", "1800–1900", "1900–1945", "1945–1990", "seit 1990", "Zukunft", "zeitlos"]
POVS = ["ich", "er/sie", "wechselnd", "sachbuch"]
LANG = re.compile(r"^[a-z]{2}$")


def pending(rows, books, now):
    """Which books need the second round? rows: {dnaKey: {"dna": json}} from book_dna, books: [{dnaKey, title, author}]
    (sorted: your books first). → books, at most PER_RUN"""
    todo, seen = [], set()
    for b in books:
        k = b.get("dnaKey")
        if not k or k in seen:
            continue
        seen.add(k)
        row = rows.get(k)
        dna = json.loads(row["dna"]) if row else {}
        if (dna.get("v") or 0) >= VERSION:
            continue
        if dna.get("more_tried") and now - dna["more_tried"] < RETRY_DAYS * DAY_MS:
            continue
        todo.append({**b, "dna": dna})
        if len(todo) >= PER_RUN:
            break
    return todo


def question(books, axis_list, tags_vocab, max_tags):
    """books: [{title, author, description}] → text of the question"""
    rows = []
    for i, b in enumerate(books, 1):
        text = " ".join(str(b.get("description") or "").split())
        extra = f" [Inhalt: {text[:DESCRIPTION_CHARS]}]" if text else ""
        rows.append(f"{i}. \"{b['title']}\" – {b.get('author') or 'unbekannt'}{extra}")
    axes_text = "\n".join(f"{i}. {a['left']} (1) bis {a['right']} (5)" for i, a in enumerate(axis_list, 1))
    return f"""Du bist eine erfahrene Buchhändlerin und Literaturwissenschaftlerin. Beschreibe für jedes Buch, worum es geht.

"n": Nummer aus der Liste, "t": der Titel genau so, wie er in der Liste steht
"k": 1 = du kennst das Buch sicher. 2 = du kennst es nicht sicher, aber in [eckigen Klammern] steht eine Inhaltsangabe: dann nur daraus.
     0 = weder noch, dann nichts weiter ausfüllen.
"th": 1 bis 4 Themen, das wichtigste zuerst, nur aus dieser Liste: {", ".join(THEMES)}
"z": wann die Handlung spielt, eines von: {", ".join(ERAS)} (Sachbuch: worüber es hauptsächlich geht; weglassen, wenn unklar)
"p": wer erzählt, eines von: {", ".join(POVS)}
"ol": Sprache der Erstausgabe als ISO-Code ("de", "en", "ja", "es" …)
"a": {len(axis_list)} Zahlen von 1 bis 5, wie sich das Buch liest:
{axes_text}
"s": 0 bis {max_tags} Schlagwörter, nur aus dieser Liste: {", ".join(tags_vocab)}

Bücher:
{chr(10).join(rows)}"""


def schema(tags_vocab, axes_count=8, max_tags=8):
    # no "" in an enum: Gemini rejects the whole request with 400 (all models, December 2026); unclear = leave it out
    text, number = {"type": "STRING"}, {"type": "INTEGER"}
    return {"type": "ARRAY", "items": {"type": "OBJECT", "required": ["n", "t", "k"], "properties": {
        "n": number, "t": text, "k": number,
        "th": {"type": "ARRAY", "items": {"type": "STRING", "enum": THEMES}, "maxItems": 4},
        "z": {"type": "STRING", "enum": ERAS}, "p": {"type": "STRING", "enum": POVS}, "ol": text,
        "a": {"type": "ARRAY", "items": number, "minItems": axes_count, "maxItems": axes_count},
        "s": {"type": "ARRAY", "items": {"type": "STRING", "enum": list(tags_vocab)}, "maxItems": max_tags}}}}


def read(text, titles, axes_count, tags_vocab, max_tags):
    """→ {number: {known: 0/1/2, themes, era, pov, lang, axes, tags}} (only matching titles)"""
    result = {}
    for e in ai.entries(text):
        n = ai._whole(e.get("n"))
        if not (1 <= n <= len(titles)) or not ai.same_title(e.get("t"), titles[n - 1]):
            continue
        known = ai._whole(e.get("k"))
        if known not in (1, 2):
            result[n] = {"known": 0}
            continue
        themes = []
        for t in e.get("th") or []:
            t = str(t).strip()
            if t in THEMES and t not in themes:
                themes.append(t)
        try:
            axes = [float(v) for v in (e.get("a") or [])]
        except (TypeError, ValueError):
            axes = []
        tags = []
        for t in e.get("s") or []:
            t = str(t).lower().strip()
            if t in tags_vocab and t not in tags:
                tags.append(t)
        era, pov, lang = str(e.get("z") or ""), str(e.get("p") or ""), str(e.get("ol") or "").lower().strip()
        result[n] = {
            "known": known, "themes": themes[:4], "era": era if era in ERAS else "", "pov": pov if pov in POVS else "",
            "lang": lang if LANG.match(lang) else "",
            "axes": [round(v * 2) / 2 for v in axes] if len(axes) == axes_count and all(1 <= v <= 5 for v in axes) else [],
            "tags": tags[:max_tags],
        }
    return result


def merge(dna, answer, now, axes_count=8):
    """Old book DNA + answer → new book DNA. Axes/tags only where there were none."""
    out = dict(dna or {})
    if not answer or not answer.get("known"):
        out.setdefault("known", False)
        out["more_tried"] = now
        return out
    out.pop("more_tried", None)
    out.update({"themes": answer["themes"], "era": answer["era"], "pov": answer["pov"], "lang": answer["lang"], "v": VERSION})
    has_axes = bool(out.get("known")) and len(out.get("axes") or []) == axes_count
    if not has_axes and answer["axes"]:
        out.update({"known": True, "axes": answer["axes"], "tags": answer["tags"]})
    if answer["known"] == 2:
        out["from_description"] = True   # the AI did not know the book, it read the description
    return out


# ------------------------------------------------------------ Gemini with Google Search

def grounded(prompt, post=_post):
    """Gemini with the Google Search tool (no fixed answer format possible there) → text or ''"""
    if not gemini_ready():
        return ""
    for model in _models()[0][:3]:
        try:
            answer = post(f"{GEMINI}/models/{model}:generateContent", {
                "contents": [{"parts": [{"text": prompt + "\n\nSuche die Bücher im Netz. Antworte nur mit einer JSON-Liste, ein Objekt pro Buch."}]}],
                "tools": [{"google_search": {}}], "generationConfig": {"temperature": 0},
            }, {"x-goog-api-key": os.environ["GEMINI_API_KEY"]}, time_value=120)
            return "".join(p.get("text", "") for p in answer["candidates"][0]["content"]["parts"])
        except Exception:
            continue
    return ""


# ------------------------------------------------------------ The step in the lookup

def run(d1, items, descriptions, now, clock, end, ask_ai=ai.ask_all, search=grounded, sleep=None):
    """The second round for the books in items["dna_more"] ([{key, dnaKey, title, author}], your books first).

    descriptions: function [dnaKey…] → {dnaKey: text}. → report {pending, asked, done, from_description, searched, unknown}"""
    from lookup import read as read_rows, write   # avoid a circular import
    books = items.get("dna_more") or []
    rows = read_rows(d1, "book_dna", "key", [b["dnaKey"] for b in books], "key, dna")
    todo = pending(rows, books, now)
    report = {"pending": len(todo), "asked": 0, "done": 0, "from_description": 0, "searched": 0, "unknown": 0}
    if not todo or (ask_ai is ai.ask_all and not ai.ready()):
        return report
    texts = descriptions([b["dnaKey"] for b in todo])
    axes, tags, max_tags = items["axes"], items["tags"], items.get("maxTags", 8)
    unknown = []
    for i in range(0, len(todo), BATCH):
        if clock() > end:
            break
        batch = [{**b, "description": texts.get(b["dnaKey"], "")} for b in todo[i:i + BATCH]]
        try:
            text, provider, _model = ask_ai(question(batch, axes, tags, max_tags), schema(tags, len(axes), max_tags))
        except Exception as error:
            report["error"] = str(error)[:200]
            break
        answers = read(text, [b["title"] for b in batch], len(axes), tags, max_tags)
        report["asked"] += len(batch)
        new_rows = []
        for j, b in enumerate(batch, 1):
            a = answers.get(j)
            if a is None:
                continue   # shifted or missing: again next run
            if not a.get("known") and not b["description"]:
                unknown.append(b)
                continue
            new_rows.append(save_row(b, a, now, report, len(axes)))
        write(d1, "INSERT OR REPLACE INTO book_dna", ["key", "dna", "checked"], new_rows)
        if sleep:
            ai.wait(provider, sleep)
    # still unknown and no description anywhere: Google Search (few per night)
    for i in range(0, min(len(unknown), GROUNDED_PER_RUN), 5):
        if clock() > end:
            break
        batch = unknown[i:i + 5]
        answers = read(search(question(batch, axes, tags, max_tags)), [b["title"] for b in batch], len(axes), tags, max_tags)
        report["searched"] += len(batch)
        new_rows = [save_row(b, answers.get(j) or {"known": 0}, now, report, len(axes)) for j, b in enumerate(batch, 1)]
        write(d1, "INSERT OR REPLACE INTO book_dna", ["key", "dna", "checked"], new_rows)
    for b in unknown[GROUNDED_PER_RUN:]:
        write(d1, "INSERT OR REPLACE INTO book_dna", ["key", "dna", "checked"], [save_row(b, {"known": 0}, now, report, len(axes))])
    return report


def save_row(b, answer, now, report, axes_count):
    value = merge(b["dna"], answer, now, axes_count)
    if answer.get("known"):
        report["done"] += 1
        report["from_description"] += 1 if answer["known"] == 2 else 0
    else:
        report["unknown"] += 1
    return [b["dnaKey"], json.dumps(value, ensure_ascii=False), now]
